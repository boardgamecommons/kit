// Euchre for two pairs, with 24 cards. Pure rules: every card lives in one tabletop zone, state is plain JSON.
// Zones: `hand:<seat>`, `trick` (in play order, led by `leader`), `won:<seat>` (tricks taken this hand), `up` (the card turned up, until the
// dealer takes it), `laid` (what the dealer laid away for it) and `kitty` (three cards nobody sees).
import type { BotDifficulty, Game, GameEvent, GameOption, MoveResult, Outcome, Rng, SeatId } from '@boardgamecommons/core';
import { deck, hand, kitty, playingCards, teams, tricks, trumps, zones } from '@boardgamecommons/tabletop';
import type { Call, Play, Zones } from '@boardgamecommons/tabletop';
import { chooseMove } from './bot.ts';
import { TEAMS, handPoints, type Team } from './score.ts';

const { name, suits } = playingCards;
const PACK = playingCards.pack({ from: '9' });
const SUIT_WORD: Record<string, string> = { C: 'clubs', D: 'diamonds', S: 'spades', H: 'hearts' };
const HAND = 5;

const TARGETS: Record<string, number> = { five: 5, seven: 7, ten: 10 };
const OPTIONS: GameOption[] = [
  { id: 'stick', label: 'Dealer must name', kind: 'switch', default: false },
  { id: 'target', label: 'Play to', kind: 'choice', choices: Object.entries(TARGETS).map(([value, n]) => ({ value, label: String(n) })), default: 'ten' },
];

/** How this table plays, fixed at setup. With `stick`, a dealer everyone has passed round to twice must name trumps. */
export type House = { stick: boolean; target: number };
/** `order`: take the suit turned up or pass. `name`: name another suit or pass. `discard`: the dealer has taken the card and lays one away. */
export type Phase = 'order' | 'name' | 'discard' | 'play' | 'over';
/** Calls: `pass`; `order` for the suit turned up; `name-H` for another. Each of the last two may end in `-alone`. */
export type Move = { kind: 'call'; call: string } | { kind: 'discard'; card: string } | { kind: 'play'; card: string };
type BySeat<T> = { [seat: string]: T };
export type LastTrick = { cards: Play[]; winner: string };
export type HandResult = {
  /** The hand's number, from 1. */
  hand: number;
  /** Who named trumps, their pair, and whether they played alone. */
  maker: string;
  team: Team;
  alone: boolean;
  trump: string;
  /** Tricks the makers took. */
  taken: number;
  /** Who scored, and how much. */
  to: Team;
  points: number;
};
export type State = {
  seats: string[];
  house: House;
  zones: Zones;
  phase: Phase;
  handNo: number;
  /** The card turned up in this deal, wherever it is now. */
  turned: string;
  calls: Call[];
  trump: string | null;
  maker: string | null;
  alone: boolean;
  leader: string;
  tricksDone: number;
  /** Most recently completed trick in the current hand, cleared on a fresh deal. */
  lastTrick: LastTrick | null;
  lastHand: HandResult | null;
  /** By team. */
  scores: BySeat<number>;
};
export type View = Omit<State, 'zones'> & {
  dealer: string;
  hand: string[];
  handSizes: BySeat<number>;
  trick: Play[];
  /** The suit to follow. The left bower leads trumps, not the suit printed on it. */
  led: string | null;
  turn: string | null;
  /** The partner of a player going alone, who sits this hand out. */
  out: string | null;
  /** Tricks taken this hand. */
  taken: BySeat<number>;
  /** The card the dealer laid away: the dealer alone is told. */
  laid: string | null;
};

const H = (seat: string) => `hand:${seat}`;
const W = (seat: string) => `won:${seat}`;
const record = <T>(keys: readonly string[], f: (s: string) => T): BySeat<T> => Object.fromEntries(keys.map((s) => [s, f(s)]));
const sides = (st: Pick<State, 'seats'>) => teams.split(st.seats, TEAMS);
/** The deal moves one seat to the left each hand, and the seat to the dealer's left calls first. */
const dealerOf = (st: Pick<State, 'seats' | 'handNo'>) => st.seats[(st.handNo + 3) % 4];
const firstOf = (st: Pick<State, 'seats' | 'handNo'>) => st.seats[st.handNo % 4];
const mateOf = (st: Pick<State, 'seats'>, seat: string) => st.seats[(st.seats.indexOf(seat) + 2) % 4];
const outOf = (st: Pick<State, 'seats' | 'maker' | 'alone'>) => (st.maker !== null && st.alone ? mateOf(st, st.maker) : null);
/** Whoever plays this hand, clockwise: all four, or three when somebody goes alone. */
const playersOf = (st: Pick<State, 'seats' | 'maker' | 'alone'>) => st.seats.filter((s) => s !== outOf(st));

/** How to read the cards: both jacks of the trump colour top the trumps. Before trumps are known every card is in its own suit. */
const reading = (trump: string | null) => (trump === null ? { ...playingCards, trump: undefined } : trumps({ suit: trump, top: playingCards.bowers(trump) }));

function turnOf(st: State): string | null {
  if (st.phase === 'over') return null;
  if (st.phase === 'discard') return dealerOf(st);
  if (st.phase === 'play') return tricks.turn(playersOf(st), st.leader, st.zones.trick.length);
  return tricks.turn(st.seats, firstOf(st), st.calls.length);
}

function deal(from: Pick<State, 'seats' | 'house' | 'handNo' | 'scores' | 'lastHand'>, rng: Rng): State {
  const { seats } = from;
  let d = deck.shuffle(deck.create(PACK), rng);
  const z = zones.create([...seats.map(H), 'trick', ...seats.map(W), 'up', 'laid', 'kitty']);
  for (const [zone, n] of [...seats.map((s) => [H(s), HAND] as const), ['up', 1], ['kitty', 3]] as const) {
    const r = deck.draw(d, n);
    [d, z[zone]] = [r.deck, r.drawn];
  }
  return { ...from, zones: z, phase: 'order', turned: z.up[0], calls: [], trump: null, maker: null, alone: false, leader: firstOf(from), tricksDone: 0, lastTrick: null };
}

/** Why `seat` may not play `card` now, or null when it may. */
function playError(st: State, seat: SeatId, card: string): string | null {
  if (turnOf(st) !== seat) return 'It is not your turn to play a card.';
  const mine = st.zones[H(seat)];
  if (!hand.has(mine, card)) return `You do not hold ${name(card)}.`;
  const cards = reading(st.trump);
  const led = tricks.mustFollow(mine, st.zones.trick, cards);
  if (!led || cards.suit(card) === led) return null;
  return `You must follow suit: play one of your ${SUIT_WORD[led]}.${led === st.trump && mine.includes(playingCards.bowers(led)[1]) ? ` The ${name(playingCards.bowers(led)[1]).slice(4)} is one of them.` : ''}`;
}

const ALONE = '-alone';
/** Everything `seat` may say now. */
function callsFor(st: State, seat: SeatId): string[] {
  if ((st.phase !== 'order' && st.phase !== 'name') || turnOf(st) !== seat) return [];
  const bids = st.phase === 'order' ? ['order'] : suits.filter((s) => s !== playingCards.suit(st.turned)).map((s) => `name-${s}`);
  const stuck = st.house.stick && st.calls.length === 7;
  return [...(stuck ? [] : ['pass']), ...bids, ...bids.map((b) => b + ALONE)];
}

function parse(move: unknown): Move | string {
  if (move === null || typeof move !== 'object' || Array.isArray(move)) return 'That is not a Euchre move: send a call or a card.';
  const { kind, card, call } = move as { kind?: unknown; card?: unknown; call?: unknown };
  if (kind === 'call') return typeof call === 'string' ? { kind, call } : 'Say what you call: pass, order, or a suit.';
  if (kind !== 'play' && kind !== 'discard') return 'Euchre has three moves: call, lay a card away, or play a card.';
  return typeof card === 'string' && PACK.includes(card) ? { kind, card } : 'That is not a card in a Euchre pack, which runs from nine to ace.';
}

const fail = (error: string): MoveResult<State> => ({ ok: false, error });
const takenBy = (st: State) => record(st.seats, (s) => st.zones[W(s)].length / playersOf(st).length);

function dealNext(st: State, lastHand: HandResult | null, scores: BySeat<number>, events: GameEvent[], rng: Rng): State {
  const next = deal({ seats: st.seats, house: st.house, handNo: st.handNo + 1, scores, lastHand }, rng);
  events.push({ type: 'euchre.deal', hand: next.handNo + 1, dealer: dealerOf(next), turned: next.turned });
  return next;
}

function scoreHand(st: State, events: GameEvent[], rng: Rng): State {
  const maker = st.maker!;
  const team = sides(st)[maker] as Team;
  const won = takenBy(st);
  const taken = won[maker] + won[mateOf(st, maker)];
  const points = handPoints(taken, st.alone);
  const to = points > 0 ? team : TEAMS.find((t) => t !== team)!;
  const result: HandResult = { hand: st.handNo + 1, maker, team, alone: st.alone, trump: st.trump!, taken, to, points: Math.abs(points) };
  const scores = { ...st.scores, [to]: st.scores[to] + result.points };
  events.push({ type: 'euchre.hand-scored', result, scores });
  if (scores[to] >= st.house.target) {
    events.push({ type: 'euchre.game-over', team: to, scores });
    return { ...st, phase: 'over', scores, lastHand: result };
  }
  return dealNext(st, result, scores, events, rng);
}

function makeCall(st: State, seat: SeatId, call: string, rng: Rng): MoveResult<State> {
  if (st.phase !== 'order' && st.phase !== 'name') return fail('Trumps are settled for this hand: play a card instead.');
  if (turnOf(st) !== seat) return fail('It is not your turn to call.');
  if (!callsFor(st, seat).includes(call)) {
    if (call === 'pass') return fail('Everyone has passed twice, so the dealer must name trumps.');
    return fail(st.phase === 'order' ? 'You may order the card up, alone or not, or pass.' : `Name a suit other than ${SUIT_WORD[playingCards.suit(st.turned)]}, which was turned down${st.house.stick ? '' : ', or pass'}.`);
  }
  const calls = [...st.calls, { seat, call }];
  const events: GameEvent[] = [{ type: 'euchre.call', seat, call, ...(call === 'order' || call === `order${ALONE}` ? { trump: playingCards.suit(st.turned) } : {}) }];
  // A partner has heard the call, so none can be taken back.
  if (call === 'pass') {
    if (calls.length < 8) return { ok: true, state: { ...st, calls, phase: calls.length < 4 ? 'order' : 'name' }, events, reveal: true };
    events.push({ type: 'euchre.thrown-in', hand: st.handNo + 1 });
    return { ok: true, state: dealNext(st, st.lastHand, st.scores, events, rng), events, reveal: true };
  }
  const alone = call.endsWith(ALONE);
  const trump = st.phase === 'order' ? playingCards.suit(st.turned) : call.slice(5, 6);
  const made: State = { ...st, calls, trump, maker: seat, alone, phase: 'play' };
  const next: State = { ...made, leader: tricks.turn(st.seats, firstOf(st), outOf(made) === firstOf(st) ? 1 : 0) };
  const dealer = dealerOf(st);
  // A dealer whose partner goes alone sits out, so the card stays where it is.
  if (st.phase === 'name' || outOf(made) === dealer) return { ok: true, state: next, events, reveal: true };
  events.push({ type: 'euchre.picked-up', seat: dealer, card: st.turned });
  return { ok: true, state: { ...next, zones: zones.move(st.zones, st.turned, H(dealer)), phase: 'discard' }, events, reveal: true };
}

function layAway(st: State, seat: SeatId, card: string): MoveResult<State> {
  if (st.phase !== 'discard') return fail('Only a dealer who has just taken the turned card lays one away.');
  if (turnOf(st) !== seat) return fail('The dealer lays a card away, not you.');
  const done = kitty.discard(st.zones[H(seat)], [card], 1);
  if (!done) return fail(`You do not hold ${name(card)}.`);
  // The card is not named: only the dealer knows which it was. Taking it back would show a partner second thoughts, so it is final too.
  return { ok: true, state: { ...st, zones: { ...st.zones, [H(seat)]: done.hand, laid: done.kitty }, phase: 'play' }, events: [{ type: 'euchre.laid-away', seat }], reveal: true };
}

function playCard(st: State, seat: SeatId, card: string, rng: Rng): MoveResult<State> {
  const players = playersOf(st);
  let z = zones.move(st.zones, card, 'trick');
  let next: State = { ...st, zones: z };
  const events: GameEvent[] = [{ type: 'euchre.play', seat, card }];
  // A card taken back would tell a partner what no play may, so none can be.
  if (z.trick.length < players.length) return { ok: true, state: next, events, reveal: true };
  const cards = tricks.plays(players, st.leader, z.trick);
  const winner = cards[tricks.winner(z.trick, reading(st.trump))].seat;
  for (const { card: c } of cards) z = zones.move(z, c, W(winner));
  next = { ...next, zones: z, leader: winner, tricksDone: st.tricksDone + 1, lastTrick: { cards, winner } };
  events.push({ type: 'euchre.trick-won', seat: winner, cards: cards.map((c) => c.card), by: cards.map((c) => c.seat) });
  return { ok: true, state: next.tricksDone < HAND ? next : scoreHand(next, events, rng), events, reveal: true };
}

function legalMoves(st: State, seat: SeatId): Move[] {
  if (turnOf(st) !== seat) return [];
  if (st.phase === 'order' || st.phase === 'name') return callsFor(st, seat).map((call) => ({ kind: 'call', call }));
  const mine = [...st.zones[H(seat)]].sort(reading(st.trump).compare);
  if (st.phase === 'discard') return mine.map((card) => ({ kind: 'discard', card }));
  return mine.filter((c) => !playError(st, seat, c)).map((card) => ({ kind: 'play', card }));
}

/** Hands the bot its own seat's view and the tricks already played, never the state, so it cannot see another hand, its partner's included. */
function botMove(st: State, seat: SeatId, rng: Rng, difficulty: BotDifficulty = 'normal'): Move {
  const view = euchre.projectView(st, seat);
  const played = tricks.finished(playersOf(st), (s) => st.zones[W(s)], reading(st.trump));
  return chooseMove({ ...view, tricks: played }, seat, legalMoves(st, seat), rng, difficulty);
}

const euchre: Game<State, Move, View> = {
  id: 'euchre',
  name: 'Euchre',
  minSeats: 4,
  maxSeats: 4,
  options: OPTIONS,
  setup({ seats, rng, options }) {
    if (seats.length !== 4) throw new Error('Euchre needs exactly four seats.');
    const house = { stick: options?.stick === true, target: TARGETS[String(options?.target ?? 'ten')] };
    return deal({ seats: [...seats], house, handNo: 0, scores: record(TEAMS, () => 0), lastHand: null }, rng);
  },
  activeSeats(st) {
    const turn = turnOf(st);
    return turn === null ? [] : [turn];
  },
  getLegalMoves: legalMoves,
  applyMove(st, seat, move, rng) {
    if (st.phase === 'over') return fail('The game is over, so no more cards can be played.');
    if (!st.seats.includes(seat)) return fail('You are not seated at this table.');
    const m = parse(move);
    if (typeof m === 'string') return fail(m);
    if (m.kind === 'call') return makeCall(st, seat, m.call, rng);
    if (m.kind === 'discard') return layAway(st, seat, m.card);
    if (st.phase === 'discard') return fail('Cards cannot be played until the dealer has laid one away.');
    if (st.phase !== 'play') return fail('Cards cannot be played until trumps are made.');
    if (seat === outOf(st)) return fail('Your partner is playing alone, so you sit this hand out.');
    const err = playError(st, seat, m.card);
    return err ? fail(err) : playCard(st, seat, m.card, rng);
  },
  projectView(st, seat) {
    // Named one by one, so nothing added to the state is shown by accident.
    const { seats, house, phase, handNo, turned, calls, trump, maker, alone, leader, tricksDone, lastTrick, lastHand, scores, zones: z } = st;
    const cards = reading(trump);
    return {
      seats, house, phase, handNo, turned, calls, trump, maker, alone, leader, tricksDone, lastTrick, lastHand, scores,
      dealer: dealerOf(st),
      hand: seat !== null && seats.includes(seat) ? [...z[H(seat)]].sort(cards.compare) : [],
      handSizes: record(seats, (s) => z[H(s)].length),
      trick: tricks.plays(playersOf(st), leader, z.trick),
      led: z.trick.length ? cards.suit(z.trick[0]) : null,
      turn: turnOf(st),
      out: outOf(st),
      taken: takenBy(st),
      laid: kitty.seen(z.laid, dealerOf(st), seat)[0] ?? null,
    };
  },
  computeBotMove: (st, seat, rng, difficulty) => botMove(st, seat, rng, difficulty),
  handleAbandon: (st) => st,
  outcome(st): Outcome | null {
    if (st.phase !== 'over') return null;
    const won = TEAMS.reduce((a, b) => (st.scores[b] > st.scores[a] ? b : a));
    return teams.outcome(sides(st), [won], st.scores);
  },
  teams: sides,
  // Everyone saw the card turned up, so its name is never a secret; whether the dealer kept it is, and no view or event says. Partners don't see
  // each other's cards and may not talk in private, so there is no `secretAudiences` and no `teamChat`.
  secretsFor: (st, viewer) =>
    [...st.seats.filter((s) => s !== viewer).flatMap((s) => st.zones[H(s)]), ...st.zones.kitty, ...(viewer === dealerOf(st) ? [] : st.zones.laid)].filter((c) => c !== st.turned),
};

export default euchre;
