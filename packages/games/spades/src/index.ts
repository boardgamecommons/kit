// Spades for two pairs. Pure rules: every card lives in one tabletop zone, state is plain JSON.
// Zones: `hand:<seat>`, `trick` (in play order, led by `leader`) and `won:<seat>` (tricks taken this hand).
import type { BotDifficulty, Game, GameEvent, GameOption, MoveResult, Outcome, Rng, SeatId } from '@boardgamecommons/core';
import { deck, hand, playingCards, teams, tricks, zones } from '@boardgamecommons/tabletop';
import type { Play, Zones } from '@boardgamecommons/tabletop';
import { chooseMove } from './bot.ts';
import { sideResult, type SideResult } from './score.ts';

const { ids: ALL, suit, name, compare } = playingCards;
const CARDS = { ...playingCards, trump: 'S' };
const SUIT_ONE: Record<string, string> = { C: 'club', D: 'diamond', S: 'spade', H: 'heart' };
export const TEAMS = ['Gold', 'Silver'] as const;
export type Team = (typeof TEAMS)[number];

const OPTIONS: GameOption[] = [
  { id: 'nil', label: 'Nil bids', kind: 'switch', default: true },
  { id: 'bags', label: 'Bag penalty', kind: 'switch', default: true },
  { id: 'target', label: 'Play to', kind: 'choice', choices: ['500', '300', '200'].map((value) => ({ value, label: value })), default: '500' },
];

/** How this table plays, fixed at setup. */
export type House = { nil: boolean; bags: boolean; target: number };
type Phase = 'bid' | 'play' | 'over';
export type Move = { kind: 'bid'; tricks: number } | { kind: 'play'; card: string };
type BySeat<T> = { [seat: string]: T };
export type LastTrick = { cards: Play[]; winner: string };
export type State = {
  seats: string[];
  house: House;
  zones: Zones;
  phase: Phase;
  handNo: number;
  /** What each seat has said it will take; null until it has. 0 is nil. */
  bids: BySeat<number | null>;
  leader: string;
  tricksDone: number;
  broken: boolean;
  /** Most recently completed trick in the current hand, cleared on a fresh deal. */
  lastTrick: LastTrick | null;
  /** What each pair made of the hand before this one. */
  lastHand: BySeat<SideResult> | null;
  /** By team. */
  scores: BySeat<number>;
  /** Tricks over the bid, by team, on the way to ten. */
  bags: BySeat<number>;
};
export type View = Omit<State, 'zones'> & {
  dealer: string;
  hand: string[];
  handSizes: BySeat<number>;
  trick: Play[];
  turn: string | null;
  /** Tricks taken this hand. */
  taken: BySeat<number>;
};

const H = (seat: string) => `hand:${seat}`;
const W = (seat: string) => `won:${seat}`;
const record = <T>(keys: readonly string[], f: (s: string) => T): BySeat<T> => Object.fromEntries(keys.map((s) => [s, f(s)]));
const sides = (st: Pick<State, 'seats'>) => teams.split(st.seats, TEAMS);
/** The deal moves one seat to the left each hand, and the seat to the dealer's left bids and leads first. */
const firstOf = (st: Pick<State, 'seats' | 'handNo'>) => st.seats[st.handNo % 4];
const dealerOf = (st: Pick<State, 'seats' | 'handNo'>) => st.seats[(st.handNo + 3) % 4];

function turnOf(st: State): string | null {
  if (st.phase === 'over') return null;
  if (st.phase === 'play') return tricks.turn(st.seats, st.leader, st.zones.trick.length);
  return tricks.turn(st.seats, firstOf(st), st.seats.filter((s) => st.bids[s] !== null).length);
}

function deal(from: Pick<State, 'seats' | 'house' | 'handNo' | 'scores' | 'bags' | 'lastHand'>, rng: Rng): State {
  const { seats } = from;
  let d = deck.shuffle(deck.create(ALL), rng);
  const z = zones.create([...seats.map(H), 'trick', ...seats.map(W)]);
  for (const s of seats) {
    const r = deck.draw(d, 13);
    d = r.deck;
    z[H(s)] = r.drawn;
  }
  return { ...from, zones: z, phase: 'bid', bids: record(seats, () => null), leader: firstOf(from), tricksDone: 0, broken: false, lastTrick: null };
}

/** Why `seat` may not play `card` now, or null when it may. */
function playError(st: State, seat: SeatId, card: string): string | null {
  if (turnOf(st) !== seat) return 'It is not your turn to play a card.';
  const mine = st.zones[H(seat)];
  if (!hand.has(mine, card)) return `You do not hold ${name(card)}.`;
  const { trick } = st.zones;
  if (!trick.length) return suit(card) === 'S' && !st.broken && mine.some((c) => suit(c) !== 'S') ? 'Spades have not been broken yet.' : null;
  const led = tricks.mustFollow(mine, trick, CARDS);
  return led && suit(card) !== led ? `You must follow suit: play a ${SUIT_ONE[led]}.` : null;
}

function bidError(st: State, seat: SeatId, n: number): string | null {
  if (st.phase !== 'bid') return 'Bidding is over for this hand: play a card instead.';
  if (turnOf(st) !== seat) return 'It is not your turn to bid.';
  return n === 0 && !st.house.nil ? 'This table plays without nil: bid at least 1.' : null;
}

function parse(move: unknown): Move | string {
  if (move === null || typeof move !== 'object' || Array.isArray(move)) return 'That is not a Spades move: send a bid or a card.';
  const { kind, card, tricks: n } = move as { kind?: unknown; card?: unknown; tricks?: unknown };
  if (kind === 'bid') return Number.isInteger(n) && (n as number) >= 0 && (n as number) <= 13 ? { kind, tricks: n as number } : 'Bid a whole number of tricks from 0 to 13.';
  if (kind !== 'play') return 'Spades has only two moves: bid, or play a card.';
  return typeof card === 'string' && ALL.includes(card) ? { kind, card } : 'That is not a card in a standard deck.';
}

const fail = (error: string): MoveResult<State> => ({ ok: false, error });
const takenBy = (st: State) => record(st.seats, (s) => st.zones[W(s)].length / 4);

function scoreHand(st: State, events: GameEvent[], rng: Rng): { state: State; reveal: boolean } {
  const [side, taken] = [sides(st), takenBy(st)];
  const result = record(TEAMS, (t) => {
    const pair = st.seats.filter((s) => side[s] === t);
    return sideResult(pair.map((s) => st.bids[s]!), pair.map((s) => taken[s]), st.bags[t], st.house.bags);
  });
  const scores = record(TEAMS, (t) => st.scores[t] + result[t].points);
  const bags = record(TEAMS, (t) => result[t].bags);
  events.push({ type: 'spades.hand-scored', hand: st.handNo + 1, result, scores });
  const [a, b] = TEAMS.map((t) => scores[t]);
  const { target } = st.house;
  // A pair that sinks as far as the target is high has lost too, so careless bidding can't go on for ever. A tie plays on.
  if (a !== b && (Math.max(a, b) >= target || Math.min(a, b) <= -target)) {
    const won = a > b ? TEAMS[0] : TEAMS[1];
    events.push({ type: 'spades.game-over', team: won, scores });
    return { state: { ...st, phase: 'over', scores, bags, lastHand: result }, reveal: false };
  }
  const next = deal({ seats: st.seats, house: st.house, handNo: st.handNo + 1, scores, bags, lastHand: result }, rng);
  events.push({ type: 'spades.deal', hand: next.handNo + 1, dealer: dealerOf(next) });
  return { state: next, reveal: true };
}

function playCard(st: State, seat: SeatId, card: string, rng: Rng): MoveResult<State> {
  let z = zones.move(st.zones, card, 'trick');
  let next: State = { ...st, zones: z, broken: st.broken || suit(card) === 'S' };
  const events: GameEvent[] = [{ type: 'spades.play', seat, card }];
  if (z.trick.length < 4) return { ok: true, state: next, events };
  const cards = tricks.plays(st.seats, st.leader, z.trick);
  const winner = cards[tricks.winner(z.trick, CARDS)].seat;
  for (const { card: c } of cards) z = zones.move(z, c, W(winner));
  next = { ...next, zones: z, leader: winner, tricksDone: st.tricksDone + 1, lastTrick: { cards, winner } };
  events.push({ type: 'spades.trick-won', seat: winner, cards: cards.map((c) => c.card) });
  if (next.tricksDone < 13) return { ok: true, state: next, events };
  const scored = scoreHand(next, events, rng);
  return { ok: true, state: scored.state, events, reveal: scored.reveal };
}

function legalMoves(st: State, seat: SeatId): Move[] {
  if (turnOf(st) !== seat) return [];
  if (st.phase === 'bid') return Array.from({ length: 14 }, (_, n) => n).filter((n) => !bidError(st, seat, n)).map((n) => ({ kind: 'bid', tricks: n }));
  return [...st.zones[H(seat)]].sort(compare).filter((c) => !playError(st, seat, c)).map((card) => ({ kind: 'play', card }));
}

/** Hands the bot its own seat's view and the cards already played, never the state, so it cannot see another hand, its partner's included. */
function botMove(st: State, seat: SeatId, rng: Rng, difficulty: BotDifficulty = 'normal'): Move {
  const { seats, house, phase, hand: cards, bids, trick, handSizes, broken, scores, bags } = spades.projectView(st, seat);
  const side = sides(st);
  const us = side[seat];
  const them = TEAMS.find((t) => t !== us)!;
  const played = tricks.finished(st.seats, (s) => st.zones[W(s)], CARDS);
  const seen = { seats, house, phase, hand: cards, bids, trick, tricks: played, handSizes, broken, scores: [scores[us], scores[them]] as [number, number], bags: [bags[us], bags[them]] as [number, number] };
  return chooseMove(seen, seat, legalMoves(st, seat), rng, difficulty);
}

const spades: Game<State, Move, View> = {
  id: 'spades',
  name: 'Spades',
  minSeats: 4,
  maxSeats: 4,
  options: OPTIONS,
  setup({ seats, rng, options }) {
    if (seats.length !== 4) throw new Error('Spades needs exactly four seats.');
    const house = { nil: options?.nil !== false, bags: options?.bags !== false, target: Number(options?.target ?? 500) };
    return deal({ seats: [...seats], house, handNo: 0, scores: record(TEAMS, () => 0), bags: record(TEAMS, () => 0), lastHand: null }, rng);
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
    if (m.kind === 'play') {
      if (st.phase === 'bid') return fail('Cards cannot be played until everyone has bid.');
      const err = playError(st, seat, m.card);
      return err ? fail(err) : playCard(st, seat, m.card, rng);
    }
    const err = bidError(st, seat, m.tricks);
    if (err) return fail(err);
    const bids = { ...st.bids, [seat]: m.tricks };
    return { ok: true, state: { ...st, bids, phase: st.seats.every((s) => bids[s] !== null) ? 'play' : 'bid' }, events: [{ type: 'spades.bid', seat, tricks: m.tricks }] };
  },
  projectView(st, seat) {
    // Named one by one, so nothing added to the state is shown by accident.
    const { seats, house, phase, handNo, bids, leader, tricksDone, broken, lastTrick, lastHand, scores, bags, zones: z } = st;
    return {
      seats, house, phase, handNo, bids, leader, tricksDone, broken, lastTrick, lastHand, scores, bags,
      dealer: dealerOf(st),
      hand: seat !== null && st.seats.includes(seat) ? [...z[H(seat)]].sort(compare) : [],
      handSizes: record(st.seats, (s) => z[H(s)].length),
      trick: tricks.plays(st.seats, st.leader, z.trick),
      turn: turnOf(st),
      taken: takenBy(st),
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
  // A hand plays all 52 cards into the public log, so from hand 2 on no card name is hidden; only who holds it is. Partners don't see each
  // other's cards and may not talk in private, so there is no `secretAudiences` and no `teamChat`.
  secretsFor: (st, viewer) => st.seats.filter((s) => s !== viewer).flatMap((s) => st.zones[H(s)]),
};

export default spades;
