// Cribbage for two, three or two pairs. Pure rules: every card dealt lives in one tabletop zone, state is plain JSON.
// Zones: `hand:<seat>` (still held), `laid:<seat>` (played this deal), `crib:<seat>` (what that seat threw to the crib) and `crib:deck` (the card
// three players deal straight to it).
import type { BotDifficulty, Game, GameEvent, GameOption, MoveResult, Outcome, Rng, SeatId } from '@boardgamecommons/core';
import { deck, hand, playingCards, teams, zones } from '@boardgamecommons/tabletop';
import type { Play, Zones } from '@boardgamecommons/tabletop';
import { chooseMove } from './bot.ts';
import { countSteps, order, playSteps, pointsOf, value, type Step } from './score.ts';

const { ids: ALL, name } = playingCards;
export const TEAMS = ['Gold', 'Silver'] as const;

const OPTIONS: GameOption[] = [
  { id: 'target', label: 'Play to', kind: 'range', min: 61, max: 121, step: 60, default: 121 },
  { id: 'muggins', label: 'Muggins', kind: 'switch', default: false },
];

/** How this table plays, fixed at setup. With muggins, players count their own hands and may claim what others miss. */
export type House = { target: number; muggins: boolean };
/** claim and call come only with muggins: the owner says what a hand is worth, then the others answer. */
export type Phase = 'discard' | 'play' | 'claim' | 'call' | 'show' | 'over';
export type Move =
  | { kind: 'discard'; cards: string[] }
  | { kind: 'play'; card: string }
  /** What you say your hand is worth. */
  | { kind: 'claim'; points: number }
  /** What you make another player's hand. The same number as theirs lets it stand. */
  | { kind: 'call'; points: number }
  | { kind: 'next' };
type By<T> = { [key: string]: T };
/** A hand or crib counted out, and what came of it. */
export type Count = {
  seat: string;
  crib: boolean;
  cards: string[];
  steps: Step[];
  points: number;
  /** With muggins, what its owner said, and who took how much for putting that right. */
  claimed: number | null;
  muggins: { seat: string; points: number } | null;
};
export type State = {
  seats: string[];
  house: House;
  zones: Zones;
  phase: Phase;
  dealNo: number;
  dealer: string;
  starter: string | null;
  /** Every card played this deal, in order. The count now running began at `from`. */
  pile: Play[];
  from: number;
  /** Who has said go in this count. */
  gone: string[];
  turn: string | null;
  /** Hands counted this deal, in order. */
  counts: Count[];
  claim: number | null;
  /** Answers to a claim. Secret until all are in. */
  calls: By<number | null>;
  /** Who is ready for the next deal. */
  ready: By<boolean>;
  /** Points by side, and where each side's back peg stands. A side is a seat, or a pair of four players. */
  scores: By<number>;
  back: By<number>;
};
export type View = Omit<State, 'zones' | 'calls'> & {
  sides: By<string>;
  hand: string[];
  handSizes: By<number>;
  laid: By<string[]>;
  /** Cards in the crib, and which of them you threw. */
  cribSize: number;
  thrown: By<boolean>;
  mine: string[];
  /** The crib face up, once it is being counted. */
  crib: string[] | null;
  /** The running count. */
  count: number;
  /** Whose hand is waiting to be counted. */
  showing: { seat: string; crib: boolean } | null;
  called: By<boolean>;
  myCall: number | null;
};

const H = (seat: string) => `hand:${seat}`;
const L = (seat: string) => `laid:${seat}`;
const C = (seat: string) => `crib:${seat}`;
const record = <T>(keys: readonly string[], f: (s: string) => T): By<T> => Object.fromEntries(keys.map((s) => [s, f(s)]));
const byOrder = (a: string, b: string) => order(a) - order(b) || playingCards.compare(a, b);
const sum = (cards: readonly string[]) => cards.reduce((n, c) => n + value(c), 0);

/** Four players are two pairs who sit across from each other; two or three play for themselves. */
export const sidesOf = (seats: readonly string[]): By<string> => (seats.length === 4 ? teams.split(seats, TEAMS) : record(seats, (s) => s));
/** How many cards each player throws to the crib. */
export const throws = (players: number): number => (players === 2 ? 2 : 1);
const after = (seats: readonly string[], seat: string, n = 1) => seats[(seats.indexOf(seat) + n) % seats.length];
const cribOf = (st: State) => [...st.seats.flatMap((s) => st.zones[C(s)]), ...st.zones['crib:deck']];
/** The order hands are counted in: from the dealer's left round to the dealer, then the dealer's crib. */
const countOrder = (st: State) => [...st.seats.map((_, i) => ({ seat: after(st.seats, st.dealer, i + 1), crib: false })), { seat: st.dealer, crib: true }];
const showingOf = (st: State) => (st.phase === 'claim' || st.phase === 'call' ? countOrder(st)[st.counts.length] : null);
const cribOpen = (st: State) => st.counts.some((c) => c.crib) || Boolean(showingOf(st)?.crib);
const callersOf = (st: State) => {
  const side = sidesOf(st.seats);
  const owner = showingOf(st)!.seat;
  // From the owner's left, so the first of two equal answers is theirs.
  return st.seats.map((_, i) => after(st.seats, owner, i)).filter((s) => side[s] !== side[owner]);
};

function deal(from: Pick<State, 'seats' | 'house' | 'dealNo' | 'dealer' | 'scores' | 'back'>, rng: Rng): State {
  const { seats } = from;
  let d = deck.shuffle(deck.create(ALL), rng);
  const z = zones.create([...seats.map(H), ...seats.map(L), ...seats.map(C), 'crib:deck']);
  const take = (n: number) => {
    const r = deck.draw(d, n);
    d = r.deck;
    return r.drawn;
  };
  for (const s of seats) z[H(s)] = take(4 + throws(seats.length));
  if (seats.length === 3) z['crib:deck'] = take(1);
  return { ...from, zones: z, phase: 'discard', starter: null, pile: [], from: 0, gone: [], turn: null, counts: [], claim: null, calls: {}, ready: record(seats, () => false) };
}

/** Moves a side's pegs and says why. The first to reach the target wins at once, whatever is still to be counted. */
function peg(st: State, seat: string, steps: Step[], events: GameEvent[], as: string, points = pointsOf(steps)): State {
  if (!points) return st;
  const side = sidesOf(st.seats)[seat];
  const now = Math.min(st.house.target, st.scores[side] + points);
  const next = { ...st, scores: { ...st.scores, [side]: now }, back: { ...st.back, [side]: st.scores[side] } };
  events.push({ type: 'cribbage.scored', seat, as, points, steps, score: now });
  if (now < st.house.target) return next;
  events.push({ type: 'cribbage.game-over', seat, scores: next.scores });
  return { ...next, phase: 'over', turn: null };
}

/** The starter is cut from the cards nobody has. It is drawn only now, so until then no state holds it. */
function cut(st: State, events: GameEvent[], rng: Rng): State {
  const held = Object.values(st.zones).flat();
  const rest = ALL.filter((c) => !held.includes(c));
  const starter = rest[rng.int(rest.length)];
  const heels = order(starter) === 11 ? 2 : 0;
  // The cut decides these points, so its own event says so: a second event that came only with a jack would tell more than the table shows.
  events.push({ type: 'cribbage.cut', card: starter, seat: st.dealer, points: heels });
  return peg({ ...st, phase: 'play', starter, turn: after(st.seats, st.dealer) }, st.dealer, [], [], 'heels', heels);
}

const canPlay = (st: State, seat: string, count: number) => st.zones[H(seat)].some((c) => count + value(c) <= 31);

/** Finds who plays next after `seat`, says go for those who can't, and starts the count again when nobody can. */
function pass(st: State, seat: string, events: GameEvent[]): State {
  const count = sum(st.pile.slice(st.from).map((p) => p.card));
  const holds = (s: string) => st.zones[H(s)].length > 0;
  const gone = [...st.gone];
  for (let i = 1; i <= st.seats.length && count < 31; i++) {
    const s = after(st.seats, seat, i);
    if (canPlay(st, s, count)) return { ...st, turn: s, gone };
    if (holds(s) && !gone.includes(s)) {
      gone.push(s);
      events.push({ type: 'cribbage.go', seat: s });
    }
  }
  let next = st;
  // Thirty-one has had its two points already.
  if (count < 31) next = peg(st, seat, [{ kind: 'last', cards: [st.pile.at(-1)!.card], points: 1 }], events, 'last');
  if (next.phase === 'over') return next;
  next = { ...next, from: st.pile.length, gone: [] };
  const lead = st.seats.map((_, i) => after(st.seats, seat, i + 1)).find(holds);
  if (lead) return { ...next, turn: lead };
  next = { ...next, turn: null };
  return st.house.muggins ? { ...next, phase: 'claim' } : countAll(next, events);
}

const cardsOf = (st: State, at: { seat: string; crib: boolean }) => (at.crib ? cribOf(st) : [...st.zones[L(at.seat)]]).sort(byOrder);

/** Without muggins every hand counts in full, one after another, until somebody is out. */
function countAll(st: State, events: GameEvent[]): State {
  let next = st;
  for (const at of countOrder(st)) {
    const cards = cardsOf(st, at);
    const steps = countSteps(cards, st.starter!, at.crib);
    const points = pointsOf(steps);
    next = { ...next, counts: [...next.counts, { ...at, cards, steps, points, claimed: null, muggins: null }] };
    events.push({ type: 'cribbage.counted', ...at, cards, steps, points });
    next = peg(next, at.seat, steps, events, at.crib ? 'crib' : 'hand');
    if (next.phase === 'over') return next;
  }
  return { ...next, phase: 'show' };
}

/** Ends the count of one hand under muggins. `fix` is who put the claim right, and for how much. */
function settle(st: State, claimed: number, fix: Count['muggins'], events: GameEvent[]): State {
  const at = showingOf(st)!;
  const cards = cardsOf(st, at);
  const steps = countSteps(cards, st.starter!, at.crib);
  const points = pointsOf(steps);
  const last = at.crib;
  let next: State = { ...st, counts: [...st.counts, { ...at, cards, steps, points, claimed, muggins: fix }], claim: null, calls: {}, phase: last ? 'show' : 'claim' };
  events.push({ type: 'cribbage.counted', ...at, cards, steps, points, claimed });
  if (fix) next = peg(next, fix.seat, [], events, 'muggins', fix.points);
  return next;
}

const fail = (error: string): MoveResult<State> => ({ ok: false, error });
const isCount = (n: unknown): n is number => Number.isInteger(n) && (n as number) >= 0 && (n as number) <= 29;

function parse(move: unknown): Move | string {
  if (move === null || typeof move !== 'object' || Array.isArray(move)) return 'That is not a Cribbage move.';
  const { kind, card, cards, points } = move as { kind?: unknown; card?: unknown; cards?: unknown; points?: unknown };
  const isCard = (c: unknown): c is string => typeof c === 'string' && ALL.includes(c);
  if (kind === 'discard') return Array.isArray(cards) && cards.every(isCard) ? { kind, cards: [...cards] } : 'Choose cards from a standard deck for the crib.';
  if (kind === 'play') return isCard(card) ? { kind, card } : 'That is not a card in a standard deck.';
  if (kind === 'claim' || kind === 'call') return isCount(points) ? { kind, points } : 'A hand is worth a whole number from 0 to 29.';
  return kind === 'next' ? { kind } : 'That is not a Cribbage move.';
}

const WRONG: Record<Phase, string> = {
  discard: 'Everyone chooses cards for the crib first.',
  play: 'Play a card now.',
  claim: 'A hand is being counted.',
  call: 'A hand is being counted.',
  show: 'The hands have been counted: go on to the next deal.',
  over: 'The game is over.',
};
const PHASE_OF: Record<Move['kind'], Phase> = { discard: 'discard', play: 'play', claim: 'claim', call: 'call', next: 'show' };

function activeSeats(st: State): string[] {
  if (st.phase === 'over') return [];
  if (st.phase === 'discard') return st.seats.filter((s) => !st.zones[C(s)].length);
  if (st.phase === 'play') return [st.turn!];
  if (st.phase === 'claim') return [showingOf(st)!.seat];
  if (st.phase === 'call') return callersOf(st).filter((s) => st.calls[s] === null);
  return st.seats.filter((s) => !st.ready[s]);
}

function applyMove(st: State, seat: SeatId, move: unknown, rng: Rng): MoveResult<State> {
  if (!st.seats.includes(seat)) return fail('You are not seated at this table.');
  const m = parse(move);
  if (typeof m === 'string') return fail(m);
  if (st.phase !== PHASE_OF[m.kind]) return fail(WRONG[st.phase]);
  if (!activeSeats(st).includes(seat)) return fail(st.phase === 'play' ? 'It is not your turn to play a card.' : 'You have already chosen, so wait for the others.');
  const events: GameEvent[] = [];
  const mine = st.zones[H(seat)];

  if (m.kind === 'discard') {
    const n = throws(st.seats.length);
    if (m.cards.length !== n || new Set(m.cards).size !== n) return fail(`Choose ${n === 2 ? 'two different cards' : 'one card'} for the crib.`);
    const missing = m.cards.find((c) => !hand.has(mine, c));
    if (missing) return fail(`You do not hold ${name(missing)}.`);
    const next = { ...st, zones: m.cards.reduce((z, c) => zones.move(z, c, C(seat)), st.zones) };
    events.push({ type: 'cribbage.discarded', seat });
    if (activeSeats(next).length) return { ok: true, state: next, events };
    return { ok: true, state: cut(next, events, rng), events, reveal: true };
  }

  if (m.kind === 'play') {
    if (!hand.has(mine, m.card)) return fail(`You do not hold ${name(m.card)}.`);
    const run = [...st.pile.slice(st.from).map((p) => p.card), m.card];
    if (sum(run) > 31) return fail('That would take the count past 31.');
    let next: State = { ...st, zones: zones.move(st.zones, m.card, L(seat)), pile: [...st.pile, { seat, card: m.card }] };
    events.push({ type: 'cribbage.play', seat, card: m.card, count: sum(run) });
    next = peg(next, seat, playSteps(run), events, 'play');
    if (next.phase !== 'over') next = pass(next, seat, events);
    // What happens next can say what others hold, such as who has to say go, and a card taken back would tell a partner about yours.
    return { ok: true, state: next, events, reveal: true };
  }

  if (m.kind === 'claim') {
    const at = showingOf(st)!;
    const worth = pointsOf(countSteps(cardsOf(st, at), st.starter!, at.crib));
    events.push({ type: 'cribbage.claimed', ...at, points: m.points });
    let next = peg({ ...st, claim: m.points }, seat, [], events, at.crib ? 'crib' : 'hand', Math.min(m.points, worth));
    if (next.phase === 'over') return { ok: true, state: { ...settle({ ...next, phase: 'claim' }, m.points, null, events), phase: 'over' }, events, reveal: true };
    // Too many is put right at once, and the difference goes to the next side round. Whether it was too few stays unsaid until all have answered.
    if (m.points > worth) next = settle(next, m.points, { seat: callersOf(next)[0], points: m.points - worth }, events);
    else next = { ...next, phase: 'call', calls: record(callersOf(next), () => null) };
    return { ok: true, state: next, events, reveal: true };
  }

  if (m.kind === 'call') {
    if (m.points < st.claim!) return fail(`They claimed ${st.claim}: choose that to agree, or a higher number.`);
    const calls = { ...st.calls, [seat]: m.points };
    const next = { ...st, calls };
    events.push({ type: 'cribbage.answered', seat });
    if (activeSeats(next).length) return { ok: true, state: next, events };
    const at = showingOf(st)!;
    const worth = pointsOf(countSteps(cardsOf(st, at), st.starter!, at.crib));
    // Seeing some of what was missed is worth that much; seeing more than there was is worth nothing.
    const best = callersOf(st).reduce<Count['muggins']>((b, s) => {
      const found = calls[s]! <= worth ? calls[s]! - st.claim! : 0;
      return found > (b?.points ?? 0) ? { seat: s, points: found } : b;
    }, null);
    return { ok: true, state: settle(next, st.claim!, best, events), events, reveal: true };
  }

  const ready = { ...st.ready, [seat]: true };
  if (!st.seats.every((s) => ready[s])) return { ok: true, state: { ...st, ready }, events: [{ type: 'cribbage.ready', seat }] };
  const next = deal({ seats: st.seats, house: st.house, dealNo: st.dealNo + 1, dealer: after(st.seats, st.dealer), scores: st.scores, back: st.back }, rng);
  return { ok: true, state: next, events: [{ type: 'cribbage.deal', deal: next.dealNo + 1, dealer: next.dealer }], reveal: true };
}

function legalMoves(st: State, seat: SeatId): Move[] {
  if (!activeSeats(st).includes(seat)) return [];
  const mine = [...st.zones[H(seat)]].sort(byOrder);
  switch (st.phase) {
    case 'discard':
      return throws(st.seats.length) === 1 ? mine.map((c) => ({ kind: 'discard', cards: [c] })) : mine.flatMap((a, i) => mine.slice(i + 1).map((b): Move => ({ kind: 'discard', cards: [a, b] })));
    case 'play': {
      const count = sum(st.pile.slice(st.from).map((p) => p.card));
      return mine.filter((c) => count + value(c) <= 31).map((card) => ({ kind: 'play', card }));
    }
    case 'claim':
      return Array.from({ length: 30 }, (_, points) => ({ kind: 'claim', points }));
    case 'call':
      return Array.from({ length: 30 - st.claim! }, (_, i) => ({ kind: 'call', points: st.claim! + i }));
    default:
      return [{ kind: 'next' }];
  }
}

const cribbage: Game<State, Move, View> = {
  id: 'cribbage',
  name: 'Cribbage',
  minSeats: 2,
  maxSeats: 4,
  options: OPTIONS,
  setup({ seats, rng, options }) {
    if (seats.length < 2 || seats.length > 4) throw new Error('Cribbage is for two to four seats.');
    const zero = () => Object.fromEntries([...new Set(Object.values(sidesOf(seats)))].map((s) => [s, 0]));
    const house = { target: Number(options?.target ?? 121), muggins: options?.muggins === true };
    return deal({ seats: [...seats], house, dealNo: 0, dealer: seats[rng.int(seats.length)], scores: zero(), back: zero() }, rng);
  },
  activeSeats,
  getLegalMoves: legalMoves,
  applyMove,
  projectView(st, seat) {
    const mine = seat !== null && st.seats.includes(seat);
    // Named one by one, so nothing added to the state is shown by accident.
    const { seats, house, phase, dealNo, dealer, starter, pile, from, gone, turn, counts, claim, ready, scores, back, zones: z } = st;
    return {
      seats, house, phase, dealNo, dealer, starter, pile, from, gone, turn, counts, claim, ready, scores, back,
      sides: sidesOf(seats),
      hand: mine ? [...z[H(seat)]].sort(byOrder) : [],
      handSizes: record(seats, (s) => z[H(s)].length),
      laid: record(seats, (s) => z[L(s)]),
      cribSize: cribOf(st).length,
      thrown: record(seats, (s) => z[C(s)].length > 0),
      mine: mine ? z[C(seat)] : [],
      crib: cribOpen(st) ? cribOf(st).sort(byOrder) : null,
      count: sum(pile.slice(from).map((p) => p.card)),
      showing: showingOf(st),
      called: record(seats, (s) => typeof st.calls[s] === 'number'),
      myCall: mine ? (st.calls[seat] ?? null) : null,
    };
  },
  /** Hands the bot its own seat's view, never the state, so it cannot see another hand, the crib or another answer. */
  computeBotMove: (st, seat, rng, difficulty: BotDifficulty = 'normal') => chooseMove(cribbage.projectView(st, seat), seat, legalMoves(st, seat), rng, difficulty),
  handleAbandon: (st) => st,
  outcome(st): Outcome | null {
    if (st.phase !== 'over') return null;
    const side = sidesOf(st.seats);
    const won = Object.keys(st.scores).find((s) => st.scores[s] >= st.house.target)!;
    if (st.seats.length === 4) return teams.outcome(side, [won], st.scores);
    return { winners: [won], scores: st.scores };
  },
  teams: (st) => (st.seats.length === 4 ? sidesOf(st.seats) : {}),
  // Nobody knows the whole crib until it is counted, only what they threw. Partners don't see each other's cards.
  secretsFor: (st, viewer) => [
    ...st.seats.filter((s) => s !== viewer).flatMap((s) => [...st.zones[H(s)], ...(cribOpen(st) ? [] : st.zones[C(s)])]),
    ...(cribOpen(st) ? [] : st.zones['crib:deck']),
  ],
};

export default cribbage;
