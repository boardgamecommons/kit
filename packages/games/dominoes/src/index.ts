// Dominoes for two to four: Draw, Block and Fives, for each player alone or for two pairs, with a double six or a double nine set. Pure rules:
// every tile is in a hand, in the line or in the boneyard, and state is plain JSON.
import type { BotDifficulty, Game, GameEvent, GameOption, MoveResult, Outcome, Rng, SeatId } from '@boardgamecommons/core';
import { deck, dominoes, hand, teams, type Line, type LineEnd } from '@boardgamecommons/tabletop';
import { chooseMove } from './bot.ts';
import { KEPT, TEAMS, handSize, scoreEnds, settle, type Rules } from './score.ts';

const OPTIONS: GameOption[] = [
  { id: 'rules', label: 'Game', kind: 'choice', choices: [{ value: 'draw', label: 'Draw' }, { value: 'block', label: 'Block' }, { value: 'fives', label: 'Fives' }], default: 'draw' },
  { id: 'pairs', label: 'Partners', kind: 'switch', default: false, seats: [4] },
  { id: 'nine', label: 'Double nine set', kind: 'switch', default: false },
  { id: 'target', label: 'Play to', kind: 'range', min: 50, max: 250, step: 25, default: 100 },
];

/** How this table plays, fixed at setup. `set` is the highest double: 6 or 9. */
export type House = { rules: Rules; pairs: boolean; set: number; target: number };
/** `count`: the hand is over and everyone looks at the tiles left. */
export type Phase = 'play' | 'count' | 'over';
export type Move = { kind: 'lead'; tile: string } | { kind: 'play'; tile: string; end: LineEnd } | { kind: 'draw' } | { kind: 'pass' } | { kind: 'next' };
type BySeat<T> = { [seat: string]: T };
export type HandResult = {
  /** The hand's number, from 1. */
  hand: number;
  /** Who played their last tile, or null when nobody could go on. */
  out: string | null;
  /** The side that won it, or null when two were level. */
  side: string | null;
  points: number;
  /** The pips each player had left. */
  pips: BySeat<number>;
};
export type State = {
  seats: string[];
  house: House;
  phase: Phase;
  handNo: number;
  hands: BySeat<string[]>;
  yard: string[];
  line: Line;
  /** Who began this hand. */
  leader: string;
  turn: string;
  /** The tile the first hand must begin with, which its leader holds. */
  must: string | null;
  /** Numbers each player is known not to hold, because they drew or passed when those were the ends. */
  lacks: BySeat<number[]>;
  /** Who passed since the last tile went down. */
  passed: string[];
  ready: BySeat<boolean>;
  lastHand: HandResult | null;
  /** By side: a seat, or a pair. */
  scores: BySeat<number>;
};
export type View = Omit<State, 'hands' | 'yard'> & {
  hand: string[];
  handSizes: BySeat<number>;
  yard: number;
  /** Tiles that may still be drawn. */
  left: number;
  sides: BySeat<string>;
  /** Everyone's tiles, once the hand is over. */
  shown: BySeat<string[]> | null;
};

const record = <T>(keys: readonly string[], f: (s: string) => T): BySeat<T> => Object.fromEntries(keys.map((s) => [s, f(s)]));
const sidesOf = (st: Pick<State, 'seats' | 'house'>): BySeat<string> => (st.house.pairs ? teams.split(st.seats, TEAMS) : record(st.seats, (s) => s));
const after = (seats: readonly string[], seat: string) => seats[(seats.indexOf(seat) + 1) % seats.length];
/** Tiles that may still be drawn. */
const leftIn = ({ house, yard }: Pick<State, 'house' | 'yard'>) => (house.rules === 'block' ? 0 : Math.max(0, yard.length - KEPT));
const canPlay = (st: Pick<State, 'hands' | 'line'>, seat: string) => st.hands[seat].some((t) => dominoes.fits(st.line, t).length > 0);
const fail = (error: string): MoveResult<State> => ({ ok: false, error });

/** The best tile to begin with: the highest double, or failing any the heaviest tile, the one with the larger number if two weigh the same. */
const weight = (t: string) => (dominoes.isDouble(t) ? 1000 : 0) + dominoes.pips([t]) * 10 + dominoes.numbers(t)[0];

function deal(from: Pick<State, 'seats' | 'house' | 'handNo' | 'scores' | 'lastHand'>, leader: string | null, rng: Rng): State {
  const { seats, house } = from;
  let yard = deck.shuffle(deck.create(dominoes.set(house.set)), rng);
  const hands: BySeat<string[]> = {};
  for (const s of seats) {
    const r = deck.draw(yard, handSize(seats.length, house.set, house.pairs));
    [yard, hands[s]] = [r.deck, r.drawn];
  }
  const must = leader === null ? Object.values(hands).flat().reduce((a, b) => (weight(b) > weight(a) ? b : a)) : null;
  const first = leader ?? seats.find((s) => hand.has(hands[s], must!))!;
  return { ...from, phase: 'play', hands, yard: yard.cards, line: dominoes.line(), leader: first, turn: first, must, lacks: record(seats, () => []), passed: [], ready: record(seats, () => false) };
}

function parse(move: unknown): Move | string {
  if (move === null || typeof move !== 'object' || Array.isArray(move)) return 'That is not a move in Dominoes: play a tile, draw or pass.';
  const { kind, tile, end } = move as { kind?: unknown; tile?: unknown; end?: unknown };
  if (kind === 'draw' || kind === 'pass' || kind === 'next') return { kind };
  if (kind !== 'lead' && kind !== 'play') return 'That is not a move in Dominoes: play a tile, draw or pass.';
  if (typeof tile !== 'string') return 'Say which tile you play.';
  if (kind === 'lead') return { kind, tile };
  return end === 'left' || end === 'right' ? { kind, tile, end } : 'Say which end of the line the tile joins.';
}

/** Ends the hand: everyone's tiles are turned up and counted. */
function finish(st: State, out: string | null, events: GameEvent[]): State {
  const sides = sidesOf(st);
  const pips = record(st.seats, (s) => dominoes.pips(st.hands[s]));
  const bySide = record([...new Set(Object.values(sides))], (side) => st.seats.reduce((n, s) => n + (sides[s] === side ? pips[s] : 0), 0));
  const { side, points } = settle(bySide, out && sides[out], st.house.rules);
  const result: HandResult = { hand: st.handNo + 1, out, side, points, pips };
  const scores = side === null ? st.scores : { ...st.scores, [side]: st.scores[side] + points };
  // Sorted, because the order they are held in is the order they were drawn.
  events.push({ type: 'dominoes.hand-over', result, tiles: turnedUp(st), scores });
  return end({ ...st, phase: 'count', scores, lastHand: result }, events);
}

const turnedUp = (st: State) => record(st.seats, (s) => [...st.hands[s]].sort(dominoes.compare));

/** Closes the match once a side has reached the target. */
function end(st: State, events: GameEvent[]): State {
  const won = Object.keys(st.scores).find((s) => st.scores[s] >= st.house.target);
  if (won === undefined) return st;
  events.push({ type: 'dominoes.game-over', side: won, scores: st.scores });
  return { ...st, phase: 'over' };
}

/** After anything that may leave nobody able to go on. */
const blocked = (st: State) => leftIn(st) === 0 && !st.seats.some((s) => canPlay(st, s));

function putDown(st: State, seat: SeatId, tile: string, line: Line, end_: LineEnd | null): MoveResult<State> {
  const events: GameEvent[] = [{ type: 'dominoes.play', seat, tile, end: end_, open: dominoes.open(line) }];
  let next: State = { ...st, line, hands: { ...st.hands, [seat]: hand.remove(st.hands[seat], tile) }, must: null, passed: [], turn: after(st.seats, seat) };
  if (st.house.rules === 'fives') {
    const points = scoreEnds(dominoes.open(line));
    if (points) {
      const side = sidesOf(st)[seat];
      next = { ...next, scores: { ...st.scores, [side]: st.scores[side] + points } };
      events.push({ type: 'dominoes.scored', seat, points, score: next.scores[side] });
      next = end(next, events);
      if (next.phase === 'over') return { ok: true, state: next, events, reveal: true };
    }
  }
  if (!next.hands[seat].length) return { ok: true, state: finish(next, seat, events), events, reveal: true };
  if (blocked(next)) return { ok: true, state: finish(next, null, events), events, reveal: true };
  // A partner has seen the tile, so it can't be taken back. Nor can any tile once nobody can draw: the hand going on tells the player that somebody
  // holds a tile that fits, just as its ending would say that nobody does.
  return { ok: true, state: next, events, ...(st.house.pairs || leftIn(next) === 0 ? { reveal: true } : {}) };
}

/** Why `seat` may neither draw nor pass, or null when it must. */
function stuckError(st: State, seat: SeatId): string | null {
  if (!st.line.tiles.length) return 'You begin this hand, so play a tile.';
  return canPlay(st, seat) ? 'You have a tile that fits, so you must play one.' : null;
}

function applyMove(st: State, seat: SeatId, move: unknown, rng: Rng): MoveResult<State> {
  if (st.phase === 'over') return fail('The game is over, so no more tiles can be played.');
  if (!st.seats.includes(seat)) return fail('You are not seated at this table.');
  const m = parse(move);
  if (typeof m === 'string') return fail(m);
  if (st.phase === 'count') {
    if (m.kind !== 'next') return fail('This hand is over. The next is dealt once everyone is ready.');
    if (st.ready[seat]) return fail('You are ready. The next hand is dealt once everyone is.');
    const ready = { ...st.ready, [seat]: true };
    if (!st.seats.every((s) => ready[s])) return { ok: true, state: { ...st, ready }, events: [{ type: 'dominoes.ready', seat }], reveal: true };
    const next = deal({ seats: st.seats, house: st.house, handNo: st.handNo + 1, scores: st.scores, lastHand: st.lastHand }, nextLeader(st), rng);
    return { ok: true, state: next, events: [{ type: 'dominoes.deal', hand: next.handNo + 1, leader: next.leader }], reveal: true };
  }
  if (st.turn !== seat) return fail('It is not your turn yet.');
  if (m.kind === 'next') return fail('This hand is still being played.');
  if (m.kind === 'draw') {
    if (st.house.rules === 'block') return fail('In Block nobody draws. Pass if none of your tiles fits.');
    const stuck = stuckError(st, seat);
    if (stuck) return fail(stuck);
    if (!leftIn(st)) return fail('The last two tiles stay in the boneyard, so pass.');
    const { left, right } = dominoes.ends(st.line)!;
    const { deck: yard, drawn } = deck.draw({ cards: st.yard }, 1);
    // Everything held until now is without both ends. The new tile may hold any number, so what was known before no longer is.
    const next: State = { ...st, yard: yard.cards, hands: { ...st.hands, [seat]: hand.add(st.hands[seat], ...drawn) }, lacks: { ...st.lacks, [seat]: [...new Set([left, right])] } };
    const events: GameEvent[] = [{ type: 'dominoes.draw', seat }];
    return { ok: true, state: blocked(next) ? finish(next, null, events) : next, events, reveal: true };
  }
  if (m.kind === 'pass') {
    const stuck = stuckError(st, seat);
    if (stuck) return fail(stuck);
    if (leftIn(st)) return fail('Draw from the boneyard until you can play.');
    const { left, right } = dominoes.ends(st.line)!;
    const lacks = { ...st.lacks, [seat]: [...new Set([...st.lacks[seat], left, right])] };
    return { ok: true, state: { ...st, lacks, passed: [...st.passed, seat], turn: after(st.seats, seat) }, events: [{ type: 'dominoes.pass', seat }], reveal: true };
  }
  if (!hand.has(st.hands[seat], m.tile)) return fail('You do not hold that tile.');
  if (m.kind === 'lead') {
    if (st.line.tiles.length) return fail('The line has begun: join your tile to one of its ends.');
    if (st.must !== null && m.tile !== st.must) return fail(`The first hand begins with the ${dominoes.isDouble(st.must) ? 'highest double' : 'heaviest tile'}: yours is ${st.must}.`);
    return putDown(st, seat, m.tile, dominoes.lead(m.tile), null);
  }
  const ends = dominoes.ends(st.line);
  if (!ends) return fail('There is no line yet: begin it with any tile.');
  const line = dominoes.join(st.line, m.tile, m.end);
  if (!line) return fail(ends.left === ends.right ? `That tile does not fit: both ends are ${ends.left}.` : `That tile does not fit there: the ends are ${ends.left} and ${ends.right}.`);
  return putDown(st, seat, m.tile, line, m.end);
}

/** Whoever went out begins the next hand. After a blocked one it is the winner with the fewest pips, and after a level one the next player round. */
function nextLeader(st: State): string {
  const { out, side, pips } = st.lastHand!;
  if (out !== null) return out;
  if (side === null) return after(st.seats, st.leader);
  const sides = sidesOf(st);
  return st.seats.filter((s) => sides[s] === side).reduce((a, b) => (pips[b] < pips[a] ? b : a));
}

function legalMoves(st: State, seat: SeatId): Move[] {
  if (st.phase === 'count') return st.seats.includes(seat) && !st.ready[seat] ? [{ kind: 'next' }] : [];
  if (st.phase === 'over' || st.turn !== seat) return [];
  const mine = [...st.hands[seat]].sort(dominoes.compare);
  if (!st.line.tiles.length) return (st.must === null ? mine : [st.must]).map((tile) => ({ kind: 'lead', tile }));
  const plays = mine.flatMap((tile) => dominoes.fits(st.line, tile).map((e): Move => ({ kind: 'play', tile, end: e })));
  return plays.length ? plays : [{ kind: leftIn(st) ? 'draw' : 'pass' }];
}

const game: Game<State, Move, View> = {
  id: 'dominoes',
  name: 'Dominoes',
  minSeats: 2,
  maxSeats: 4,
  options: OPTIONS,
  setup({ seats, rng, options }) {
    if (seats.length < 2 || seats.length > 4) throw new Error('Dominoes is for two to four seats.');
    const house: House = { rules: (options?.rules ?? 'draw') as Rules, pairs: seats.length === 4 && options?.pairs === true, set: options?.nine === true ? 9 : 6, target: Number(options?.target ?? 100) };
    const sides = new Set(Object.values(sidesOf({ seats: [...seats], house })));
    return deal({ seats: [...seats], house, handNo: 0, scores: record([...sides], () => 0), lastHand: null }, null, rng);
  },
  activeSeats: (st) => (st.phase === 'over' ? [] : st.phase === 'count' ? st.seats.filter((s) => !st.ready[s]) : [st.turn]),
  getLegalMoves: legalMoves,
  applyMove,
  projectView(st, seat) {
    // Named one by one, so nothing added to the state is shown by accident.
    const { seats, house, phase, handNo, line, leader, turn, must, lacks, passed, ready, lastHand, scores, hands, yard } = st;
    return {
      seats, house, phase, handNo, line, leader, turn, lacks, passed, ready, lastHand, scores,
      must: seat === leader ? must : null,
      hand: seat !== null && seats.includes(seat) ? [...hands[seat]].sort(dominoes.compare) : [],
      handSizes: record(seats, (s) => hands[s].length),
      yard: yard.length,
      left: leftIn(st),
      sides: sidesOf(st),
      shown: handOver(st) ? turnedUp(st) : null,
    };
  },
  /** Hands the bot its own seat's view, never the state, so it cannot see another hand, its partner's included, or the boneyard. */
  computeBotMove: (st, seat, rng, difficulty: BotDifficulty = 'normal') => chooseMove(game.projectView(st, seat), seat, legalMoves(st, seat), rng, difficulty),
  handleAbandon: (st) => st,
  outcome(st): Outcome | null {
    if (st.phase !== 'over') return null;
    const won = Object.keys(st.scores).find((s) => st.scores[s] >= st.house.target)!;
    return st.house.pairs ? teams.outcome(sidesOf(st), [won], st.scores) : { winners: [won], scores: st.scores };
  },
  teams: (st) => (st.house.pairs ? sidesOf(st) : {}),
  // Partners don't see each other's tiles and may not talk in private, so there is no `secretAudiences` and no `teamChat`.
  secretsFor: (st, viewer) => [...(handOver(st) ? [] : st.seats.filter((s) => s !== viewer).flatMap((s) => st.hands[s])), ...st.yard],
};

/** Hands are turned up once a hand is over. A match of Fives can be won in the middle of one, and then nobody has to show theirs. */
function handOver(st: State): boolean {
  return st.phase !== 'play' && st.lastHand?.hand === st.handNo + 1;
}

export default game;
