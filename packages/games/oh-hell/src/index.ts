// Oh Hell for three to seven. Pure rules: every card lives in one tabletop zone, state is plain JSON.
// Zones: `hand:<seat>`, `trick` (in play order, led by `leader`), `won:<seat>` (tricks taken this hand), `turned` (the card that names trumps)
// and `stock` (the cards nobody was dealt, which nobody sees).
import type { BotDifficulty, Game, GameEvent, GameOption, MoveResult, Outcome, Rng, SeatId } from '@boardgamecommons/core';
import { deck, hand, playingCards, tricks, zones } from '@boardgamecommons/tabletop';
import type { Play, Zones } from '@boardgamecommons/tabletop';
import { chooseMove } from './bot.ts';
import { handSizes, points, type Order, type Scoring } from './score.ts';

const { ids: ALL, suit, name, compare } = playingCards;
const SUIT_ONE: Record<string, string> = { C: 'club', D: 'diamond', S: 'spade', H: 'heart' };

const OPTIONS: GameOption[] = [
  { id: 'order', label: 'Hands', kind: 'choice', choices: [{ value: 'both', label: 'Down, then up' }, { value: 'down', label: 'Shrinking' }, { value: 'up', label: 'Growing' }], default: 'both' },
  { id: 'most', label: 'Biggest hand', kind: 'choice', choices: [{ value: 'five', label: '5 cards' }, { value: 'seven', label: '7 cards' }, { value: 'ten', label: 'Up to 10' }], default: 'seven' },
  { id: 'scoring', label: 'A missed bid', kind: 'choice', choices: [{ value: 'exact', label: 'Scores nothing' }, { value: 'tricks', label: '1 per trick' }, { value: 'misses', label: 'Loses 1 each' }], default: 'exact' },
  { id: 'hook', label: 'Dealer can’t even the bids', kind: 'switch', default: true },
];
const MOST: Record<string, number> = { five: 5, seven: 7, ten: 10 };

/** How this table plays, fixed at setup. `hook` bars the dealer from a bid that would let everyone be right. */
export type House = { order: Order; most: number; scoring: Scoring; hook: boolean };
type Phase = 'bid' | 'play' | 'over';
export type Move = { kind: 'bid'; tricks: number } | { kind: 'play'; card: string };
type BySeat<T> = { [seat: string]: T };
export type LastTrick = { cards: Play[]; winner: string };
/** What everyone made of the hand before this one. It names no card: one played then may be hidden in a hand again now. */
export type LastHand = { handNo: number; size: number; bids: BySeat<number>; taken: BySeat<number>; points: BySeat<number>; scores: BySeat<number> };
export type State = {
  seats: string[];
  house: House;
  zones: Zones;
  phase: Phase;
  handNo: number;
  /** What each seat has said it will take; null until it has. */
  bids: BySeat<number | null>;
  leader: string;
  tricksDone: number;
  /** Most recently completed trick in the current hand, cleared on a fresh deal. */
  lastTrick: LastTrick | null;
  lastHand: LastHand | null;
  scores: BySeat<number>;
};
export type View = Omit<State, 'zones'> & {
  dealer: string;
  /** Cards dealt to each player in every hand of the match. */
  sizes: number[];
  size: number;
  /** The card that names trumps, and its suit. */
  turned: string;
  trump: string;
  stock: number;
  hand: string[];
  handSizes: BySeat<number>;
  trick: Play[];
  turn: string | null;
  /** Tricks taken this hand. */
  taken: BySeat<number>;
  /** The one bid the dealer may not make, once everyone else has bid. */
  barred: number | null;
};

const H = (seat: string) => `hand:${seat}`;
const W = (seat: string) => `won:${seat}`;
const record = <T>(keys: readonly string[], f: (s: string) => T): BySeat<T> => Object.fromEntries(keys.map((s) => [s, f(s)]));
const sizesOf = (st: Pick<State, 'seats' | 'house'>) => handSizes(st.house.order, st.house.most, st.seats.length);
const sizeOf = (st: Pick<State, 'seats' | 'house' | 'handNo'>) => sizesOf(st)[st.handNo];
/** The deal moves one seat to the left each hand, and the seat to the dealer's left bids and leads first. */
const firstOf = (st: Pick<State, 'seats' | 'handNo'>) => st.seats[st.handNo % st.seats.length];
const dealerOf = (st: Pick<State, 'seats' | 'handNo'>) => st.seats[(st.handNo + st.seats.length - 1) % st.seats.length];
const trumpOf = (st: State) => suit(st.zones.turned[0]);
const cardsOf = (st: State) => ({ ...playingCards, trump: trumpOf(st) });

function turnOf(st: State): string | null {
  if (st.phase === 'over') return null;
  if (st.phase === 'play') return tricks.turn(st.seats, st.leader, st.zones.trick.length);
  return tricks.turn(st.seats, firstOf(st), st.seats.filter((s) => st.bids[s] !== null).length);
}

function barredBid(st: State): number | null {
  if (!st.house.hook || st.phase !== 'bid' || turnOf(st) !== dealerOf(st)) return null;
  const left = sizeOf(st) - st.seats.reduce((n, s) => n + (st.bids[s] ?? 0), 0);
  return left >= 0 ? left : null;
}

function deal(from: Pick<State, 'seats' | 'house' | 'handNo' | 'scores' | 'lastHand'>, rng: Rng): State {
  const { seats } = from;
  let d = deck.shuffle(deck.create(ALL), rng);
  const z = zones.create([...seats.map(H), 'trick', ...seats.map(W), 'turned', 'stock']);
  for (const [zone, count] of [...seats.map((s) => [H(s), sizeOf(from)] as const), ['turned', 1] as const]) {
    const r = deck.draw(d, count);
    d = r.deck;
    z[zone] = r.drawn;
  }
  z.stock = d.cards;
  return { ...from, zones: z, phase: 'bid', bids: record(seats, () => null), leader: firstOf(from), tricksDone: 0, lastTrick: null };
}

/** Why `seat` may not play `card` now, or null when it may. */
function playError(st: State, seat: SeatId, card: string): string | null {
  if (turnOf(st) !== seat) return 'It is not your turn to play a card.';
  const mine = st.zones[H(seat)];
  if (!hand.has(mine, card)) return `You do not hold ${name(card)}.`;
  const led = tricks.mustFollow(mine, st.zones.trick, playingCards);
  return led && suit(card) !== led ? `You must follow suit: play a ${SUIT_ONE[led]}.` : null;
}

function bidError(st: State, seat: SeatId, n: number): string | null {
  if (st.phase !== 'bid') return 'Bidding is over for this hand: play a card instead.';
  if (turnOf(st) !== seat) return 'It is not your turn to bid.';
  const size = sizeOf(st);
  if (n > size) return `This hand has only ${size} trick${size === 1 ? '' : 's'}.`;
  return n === barredBid(st) ? `The bids can’t add up to ${size}, so you deal and can’t bid ${n}.` : null;
}

function parse(move: unknown): Move | string {
  if (move === null || typeof move !== 'object' || Array.isArray(move)) return 'That is not an Oh Hell move: send a bid or a card.';
  const { kind, card, tricks: n } = move as { kind?: unknown; card?: unknown; tricks?: unknown };
  if (kind === 'bid') return Number.isInteger(n) && (n as number) >= 0 ? { kind, tricks: n as number } : 'Bid a whole number of tricks, 0 or more.';
  if (kind !== 'play') return 'Oh Hell has only two moves: bid, or play a card.';
  return typeof card === 'string' && ALL.includes(card) ? { kind, card } : 'That is not a card in a standard deck.';
}

const fail = (error: string): MoveResult<State> => ({ ok: false, error });
const takenBy = (st: State) => record(st.seats, (s) => st.zones[W(s)].length / st.seats.length);

function scoreHand(st: State, events: GameEvent[], rng: Rng): State {
  const taken = takenBy(st);
  const bids = record(st.seats, (s) => st.bids[s]!);
  const made = record(st.seats, (s) => points(bids[s], taken[s], st.house.scoring));
  const scores = record(st.seats, (s) => st.scores[s] + made[s]);
  events.push({ type: 'oh-hell.hand-scored', hand: st.handNo + 1, bids, taken, points: made, scores, turned: st.zones.turned[0] });
  const lastHand: LastHand = { handNo: st.handNo, size: sizeOf(st), bids, taken, points: made, scores };
  if (st.handNo + 1 === sizesOf(st).length) {
    const best = Math.max(...Object.values(scores));
    events.push({ type: 'oh-hell.game-over', winners: st.seats.filter((s) => scores[s] === best), scores });
    return { ...st, phase: 'over', scores, lastHand };
  }
  const next = deal({ seats: st.seats, house: st.house, handNo: st.handNo + 1, scores, lastHand }, rng);
  events.push({ type: 'oh-hell.deal', hand: next.handNo + 1, dealer: dealerOf(next), size: sizeOf(next), turned: next.zones.turned[0] });
  return next;
}

function playCard(st: State, seat: SeatId, card: string, rng: Rng): MoveResult<State> {
  let z = zones.move(st.zones, card, 'trick');
  let next: State = { ...st, zones: z };
  const events: GameEvent[] = [{ type: 'oh-hell.play', seat, card }];
  // The others have seen a card or a bid once it is made, so neither can be taken back.
  if (z.trick.length < st.seats.length) return { ok: true, state: next, events, reveal: true };
  const cards = tricks.plays(st.seats, st.leader, z.trick);
  const winner = cards[tricks.winner(z.trick, cardsOf(st))].seat;
  for (const { card: c } of cards) z = zones.move(z, c, W(winner));
  next = { ...next, zones: z, leader: winner, tricksDone: st.tricksDone + 1, lastTrick: { cards, winner } };
  events.push({ type: 'oh-hell.trick-won', seat: winner, cards: cards.map((c) => c.card) });
  return { ok: true, state: next.tricksDone < sizeOf(st) ? next : scoreHand(next, events, rng), events, reveal: true };
}

function legalMoves(st: State, seat: SeatId): Move[] {
  if (turnOf(st) !== seat) return [];
  if (st.phase === 'bid') return Array.from({ length: sizeOf(st) + 1 }, (_, n) => n).filter((n) => !bidError(st, seat, n)).map((n) => ({ kind: 'bid', tricks: n }));
  return [...st.zones[H(seat)]].sort(compare).filter((c) => !playError(st, seat, c)).map((card) => ({ kind: 'play', card }));
}

/** Hands the bot its own seat's view and the cards already played, never the state, so it cannot see another hand or the stock. */
function botMove(st: State, seat: SeatId, rng: Rng, difficulty: BotDifficulty = 'normal'): Move {
  const { seats, house, phase, size, turned, hand: cards, bids, trick, handSizes: held, leader, scores, barred } = ohHell.projectView(st, seat);
  const played = tricks.finished(st.seats, (s) => st.zones[W(s)], cardsOf(st));
  return chooseMove({ seats, house, phase, size, turned, hand: cards, bids, trick, tricks: played, handSizes: held, leader, scores, barred, handsLeft: sizesOf(st).length - st.handNo - 1 }, seat, legalMoves(st, seat), rng, difficulty);
}

const ohHell: Game<State, Move, View> = {
  id: 'oh-hell',
  name: 'Oh Hell',
  minSeats: 3,
  maxSeats: 7,
  options: OPTIONS,
  setup({ seats, rng, options }) {
    if (seats.length < 3 || seats.length > 7) throw new Error('Oh Hell needs three to seven seats.');
    const house: House = { order: (options?.order as Order) ?? 'both', most: MOST[String(options?.most ?? 'seven')], scoring: (options?.scoring as Scoring) ?? 'exact', hook: options?.hook !== false };
    return deal({ seats: [...seats], house, handNo: 0, scores: record([...seats], () => 0), lastHand: null }, rng);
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
    return { ok: true, state: { ...st, bids, phase: st.seats.every((s) => bids[s] !== null) ? 'play' : 'bid' }, events: [{ type: 'oh-hell.bid', seat, tricks: m.tricks }], reveal: true };
  },
  projectView(st, seat) {
    // Named one by one, so nothing added to the state is shown by accident.
    const { seats, house, phase, handNo, bids, leader, tricksDone, lastTrick, lastHand, scores, zones: z } = st;
    return {
      seats, house, phase, handNo, bids, leader, tricksDone, lastTrick, lastHand, scores,
      dealer: dealerOf(st),
      sizes: sizesOf(st),
      size: sizeOf(st),
      turned: z.turned[0],
      trump: trumpOf(st),
      stock: z.stock.length,
      hand: seat !== null && seats.includes(seat) ? [...z[H(seat)]].sort(compare) : [],
      handSizes: record(seats, (s) => z[H(s)].length),
      trick: tricks.plays(seats, leader, z.trick),
      turn: turnOf(st),
      taken: takenBy(st),
      barred: barredBid(st),
    };
  },
  computeBotMove: (st, seat, rng, difficulty) => botMove(st, seat, rng, difficulty),
  handleAbandon: (st) => st,
  outcome(st): Outcome | null {
    if (st.phase !== 'over') return null;
    const best = Math.max(...Object.values(st.scores));
    return { winners: st.seats.filter((s) => st.scores[s] === best), scores: st.scores };
  },
  // The stock is hidden from everyone for the whole hand. A card shown in an earlier hand stays in the log, so only where it is now is secret.
  secretsFor: (st, viewer) => [...st.zones.stock, ...st.seats.filter((s) => s !== viewer).flatMap((s) => st.zones[H(s)])],
};

export default ohHell;
