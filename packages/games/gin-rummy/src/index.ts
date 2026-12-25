// Gin rummy for two. Pure rules: every card is in one tabletop zone, and state is plain JSON.
// Zones: `hand:<seat>`, `stock` (which nobody may see), `pile` (the discards, newest last) and `laid` (cards laid off on a knocker's melds).
import type { BotDifficulty, Game, GameEvent, GameOption, MoveResult, Outcome, Rng, SeatId } from '@boardgamecommons/core';
import { deck, hand, playingCards, zones, type Zones } from '@boardgamecommons/tabletop';
import { chooseMove } from './bot.ts';
import { BONUS } from './score.ts';
import { bySuit, deadwoodWithout, extensions, group, numberOf, worthOf, type Grouping } from './melds.ts';

const { ids: ALL, name } = playingCards;
/** The hand is void once a turn ends with this many cards left in the stock. */
export const LAST = 2;

const OPTIONS: GameOption[] = [
  { id: 'target', label: 'Play to', kind: 'range', min: 50, max: 150, step: 50, default: 100 },
  { id: 'oklahoma', label: 'Oklahoma', kind: 'switch', default: false },
];

/** How this table plays, fixed at setup. In Oklahoma the first card turned up says how much deadwood a player may knock with. */
export type House = { target: number; oklahoma: boolean };
/** offer: the first upcard goes to the non-dealer, then the dealer. layoff: a player has knocked and the other lays cards off. show: the hand is over. */
export type Phase = 'offer' | 'draw' | 'discard' | 'layoff' | 'show' | 'over';
export type Move =
  | { kind: 'take' }
  | { kind: 'pass' }
  | { kind: 'draw' }
  | { kind: 'discard'; card: string }
  /** Discards the card and lays the rest down. */
  | { kind: 'knock'; card: string }
  /** Puts a card on one of the knocker's melds. */
  | { kind: 'lay'; card: string; meld: number }
  | { kind: 'done' }
  | { kind: 'next' };
type By<T> = { [seat: string]: T };
/** One turn as both players saw it. */
export type Turn = {
  seat: string;
  /** The discard that lay there to be taken, and whether it was. */
  offered: string | null;
  took: boolean;
  /** What was thrown, once it has been. */
  threw: string | null;
};
export type Knock = { seat: string; gin: boolean; melds: string[][]; loose: string[]; deadwood: number };
export type HandResult = {
  /** The hand's number, from 1. */
  hand: number;
  how: 'knock' | 'gin' | 'undercut' | 'void';
  /** Who scored, or null when the stock ran out. */
  winner: string | null;
  points: number;
  /** The part of the points that is a bonus. */
  bonus: number;
  hands: By<Grouping> | null;
  laid: string[];
};
export type State = {
  seats: string[];
  house: House;
  zones: Zones;
  phase: Phase;
  handNo: number;
  dealer: string;
  turn: string;
  /** The most deadwood a player may knock with. */
  limit: number;
  /** The card just taken from the discards, which may not go straight back. */
  taken: string | null;
  turns: Turn[];
  /** Cards each player took from the discards and still holds. Everyone saw them go. */
  known: By<string[]>;
  knock: Knock | null;
  result: HandResult | null;
  ready: By<boolean>;
  scores: By<number>;
};
export type View = Omit<State, 'zones'> & {
  hand: string[];
  handSizes: By<number>;
  stock: number;
  pile: string[];
  laid: string[];
};

const H = (seat: string) => `hand:${seat}`;
const record = <T>(keys: readonly string[], f: (s: string) => T): By<T> => Object.fromEntries(keys.map((s) => [s, f(s)]));
const other = (st: Pick<State, 'seats'>, seat: string) => st.seats[1 - st.seats.indexOf(seat)];
const top = (st: State): string | undefined => st.zones.pile.at(-1);
const fail = (error: string): MoveResult<State> => ({ ok: false, error });

function deal(from: Pick<State, 'seats' | 'house' | 'handNo' | 'dealer' | 'scores'>, rng: Rng): State {
  const { seats, house, dealer } = from;
  let d = deck.shuffle(deck.create(ALL), rng);
  const take = (n: number) => {
    const r = deck.draw(d, n);
    d = r.deck;
    return r.drawn;
  };
  const z = zones.create([...seats.map(H), 'stock', 'pile', 'laid']);
  for (const s of seats) z[H(s)] = take(10);
  z.pile = take(1);
  z.stock = d.cards;
  const limit = house.oklahoma ? worthOf(z.pile[0]) : 10;
  return { ...from, zones: z, phase: 'offer', turn: other(from, dealer), limit, taken: null, turns: [], known: record(seats, () => []), knock: null, result: null, ready: record(seats, () => false) };
}

/** Nobody took the first upcard, so the non-dealer has to draw from the stock. */
const mustDraw = (st: State) => st.turns.length === 2 && st.turns.every((t) => !t.took && t.threw === null);

/** Closes a hand: points to whoever won it, and the match once they reach the target. */
function score(st: State, result: Omit<HandResult, 'hand' | 'laid'>, events: GameEvent[]): State {
  const done: HandResult = { ...result, hand: st.handNo + 1, laid: st.zones.laid };
  const scores = done.winner === null ? st.scores : { ...st.scores, [done.winner]: st.scores[done.winner] + done.points };
  events.push({ type: 'gin-rummy.hand-over', ...done, scores });
  const over = done.winner !== null && scores[done.winner] >= st.house.target;
  if (over) events.push({ type: 'gin-rummy.game-over', seat: done.winner, scores });
  return { ...st, phase: over ? 'over' : 'show', result: done, scores };
}

/** Compares the two hands once nothing more can be laid off. */
function settle(st: State, events: GameEvent[]): State {
  const { seat, melds, loose, deadwood, gin } = st.knock!;
  const rival = other(st, seat);
  const theirs = group(st.zones[H(rival)]);
  const hands = { [seat]: { melds, loose, deadwood }, [rival]: theirs };
  if (gin) return score(st, { how: 'gin', winner: seat, points: theirs.deadwood + BONUS, bonus: BONUS, hands }, events);
  if (theirs.deadwood > deadwood) return score(st, { how: 'knock', winner: seat, points: theirs.deadwood - deadwood, bonus: 0, hands }, events);
  return score(st, { how: 'undercut', winner: rival, points: deadwood - theirs.deadwood + BONUS, bonus: BONUS, hands }, events);
}

/** Every card in `cards` that fits a meld on the table. */
const layoffs = (melds: readonly string[][], cards: readonly string[]): { card: string; meld: number }[] =>
  melds.flatMap((m, meld) => extensions(m).filter((c) => cards.includes(c)).map((card) => ({ card, meld })));

function parse(move: unknown): Move | string {
  if (move === null || typeof move !== 'object' || Array.isArray(move)) return 'That is not a move in Gin rummy.';
  const { kind, card, meld } = move as { kind?: unknown; card?: unknown; meld?: unknown };
  if (kind === 'take' || kind === 'pass' || kind === 'draw' || kind === 'done' || kind === 'next') return { kind };
  if (kind !== 'discard' && kind !== 'knock' && kind !== 'lay') return 'That is not a move in Gin rummy.';
  if (typeof card !== 'string' || !ALL.includes(card)) return 'That is not a card in a standard deck.';
  if (kind !== 'lay') return { kind, card };
  return Number.isInteger(meld) && (meld as number) >= 0 ? { kind, card, meld: meld as number } : 'Say which meld the card goes on.';
}

const WRONG: Record<Phase, string> = {
  offer: 'Take the card turned up, or pass.',
  draw: 'Take a card first: the discard, or one from the stock.',
  discard: 'You have taken a card, so discard one.',
  layoff: 'Lay off cards on the melds, then count.',
  show: 'This hand is over. The next is dealt once both players are ready.',
  over: 'The game is over.',
};
const PHASES: Record<Move['kind'], Phase[]> = { take: ['offer', 'draw'], pass: ['offer'], draw: ['draw'], discard: ['discard'], knock: ['discard'], lay: ['layoff'], done: ['layoff'], next: ['show'] };

const activeSeats = (st: State): string[] => (st.phase === 'over' ? [] : st.phase === 'show' ? st.seats.filter((s) => !st.ready[s]) : [st.turn]);

function applyMove(st: State, seat: SeatId, move: unknown, rng: Rng): MoveResult<State> {
  if (!st.seats.includes(seat)) return fail('You are not seated at this table.');
  const m = parse(move);
  if (typeof m === 'string') return fail(m);
  if (st.phase === 'over') return fail(WRONG.over);
  if (!activeSeats(st).includes(seat)) return fail(st.phase === 'show' ? 'You are ready. The next hand is dealt once both players are.' : 'It is not your turn yet.');
  if (!PHASES[m.kind].includes(st.phase)) return fail(WRONG[st.phase]);
  const events: GameEvent[] = [];
  const rival = other(st, seat);
  const mine = st.zones[H(seat)];

  switch (m.kind) {
    case 'next': {
      const ready = { ...st.ready, [seat]: true };
      if (!ready[rival]) return { ok: true, state: { ...st, ready }, events: [{ type: 'gin-rummy.ready', seat }] };
      // Whoever won the hand deals the next. After a void one the same player deals again.
      const next = deal({ seats: st.seats, house: st.house, handNo: st.handNo + 1, dealer: st.result!.winner ?? st.dealer, scores: st.scores }, rng);
      return { ok: true, state: next, events: [{ type: 'gin-rummy.deal', hand: next.handNo + 1, dealer: next.dealer }], reveal: true };
    }
    case 'pass': {
      const next: State = { ...st, turns: [...st.turns, { seat, offered: top(st)!, took: false, threw: null }], turn: rival };
      return { ok: true, state: mustDraw(next) ? { ...next, phase: 'draw' } : next, events: [{ type: 'gin-rummy.pass', seat }] };
    }
    case 'take': {
      if (mustDraw(st)) return fail('You both passed on that card, so draw from the stock.');
      const card = top(st)!;
      const next: State = {
        ...st, phase: 'discard', taken: card, zones: zones.move(st.zones, card, H(seat)), known: { ...st.known, [seat]: [...st.known[seat], card] },
        turns: [...st.turns, { seat, offered: card, took: true, threw: null }],
      };
      return { ok: true, state: next, events: [{ type: 'gin-rummy.take', seat, card }] };
    }
    case 'draw': {
      const [card] = st.zones.stock;
      const next: State = { ...st, phase: 'discard', taken: null, zones: zones.move(st.zones, card, H(seat)), turns: [...st.turns, { seat, offered: mustDraw(st) ? null : (top(st) ?? null), took: false, threw: null }] };
      return { ok: true, state: next, events: [{ type: 'gin-rummy.draw', seat }, { type: 'gin-rummy.drew', seat, card, visibleTo: [seat] }], reveal: true };
    }
    case 'discard':
    case 'knock': {
      if (!hand.has(mine, m.card)) return fail(`You do not hold ${name(m.card)}.`);
      if (m.card === st.taken) return fail('You have just taken that card, so discard another.');
      const left = hand.remove(mine, m.card);
      const thrown: State = {
        ...st, taken: null, turn: rival, zones: zones.move(st.zones, m.card, 'pile'), known: { ...st.known, [seat]: hand.remove(st.known[seat], m.card) },
        turns: [...st.turns.slice(0, -1), { ...st.turns.at(-1)!, threw: m.card }],
      };
      if (m.kind === 'discard') {
        events.push({ type: 'gin-rummy.discard', seat, card: m.card });
        if (st.zones.stock.length > LAST) return { ok: true, state: { ...thrown, phase: 'draw' }, events };
        return { ok: true, state: score(thrown, { how: 'void', winner: null, points: 0, bonus: 0, hands: null }, events), events, reveal: true };
      }
      const { melds, loose, deadwood } = group(left, thrown.zones.pile);
      if (deadwood > st.limit) return fail(`That leaves ${deadwood} points of deadwood, and you may knock with ${st.limit} or less.`);
      const knock: Knock = { seat, gin: deadwood === 0, melds, loose, deadwood };
      events.push({ type: 'gin-rummy.knock', card: m.card, ...knock });
      const next: State = { ...thrown, phase: 'layoff', knock };
      // Going on or ending at once shows whether the rival has a card that fits, so a knock can't be taken back.
      const open = !knock.gin && layoffs(melds, next.zones[H(rival)]).length > 0;
      return { ok: true, state: open ? next : settle(next, events), events, reveal: true };
    }
    case 'lay': {
      const melds = st.knock!.melds;
      if (!hand.has(mine, m.card)) return fail(`You do not hold ${name(m.card)}.`);
      if (m.meld >= melds.length) return fail('There is no such meld on the table.');
      if (!extensions(melds[m.meld]).includes(m.card)) return fail('That card does not fit there. It has to be the fourth of a rank, or the next card of a run.');
      const knock: Knock = { ...st.knock!, melds: melds.map((c, i) => (i === m.meld ? [...c, m.card].sort(bySuit) : c)) };
      const next: State = { ...st, knock, zones: zones.move(st.zones, m.card, 'laid'), known: { ...st.known, [seat]: hand.remove(st.known[seat], m.card) } };
      events.push({ type: 'gin-rummy.lay', seat, card: m.card, meld: m.meld });
      return { ok: true, state: layoffs(knock.melds, next.zones[H(seat)]).length ? next : settle(next, events), events, reveal: true };
    }
    default:
      return { ok: true, state: settle(st, events), events, reveal: true };
  }
}

function legalMoves(st: State, seat: SeatId): Move[] {
  if (!activeSeats(st).includes(seat)) return [];
  const mine = [...st.zones[H(seat)]].sort(bySuit);
  switch (st.phase) {
    case 'offer':
      return [{ kind: 'take' }, { kind: 'pass' }];
    case 'draw':
      return mustDraw(st) ? [{ kind: 'draw' }] : [{ kind: 'take' }, { kind: 'draw' }];
    case 'discard': {
      const may = mine.filter((c) => c !== st.taken);
      const left = deadwoodWithout(mine.map(numberOf));
      return [...may.map((card): Move => ({ kind: 'discard', card })), ...may.filter((c) => left[mine.indexOf(c)] <= st.limit).map((card): Move => ({ kind: 'knock', card }))];
    }
    case 'layoff':
      return [...layoffs(st.knock!.melds, mine).map((l): Move => ({ kind: 'lay', ...l })), { kind: 'done' }];
    default:
      return [{ kind: 'next' }];
  }
}

const gin: Game<State, Move, View> = {
  id: 'gin-rummy',
  name: 'Gin rummy',
  minSeats: 2,
  maxSeats: 2,
  options: OPTIONS,
  setup({ seats, rng, options }) {
    if (seats.length !== 2) throw new Error('Gin rummy is for two seats.');
    const house = { target: Number(options?.target ?? 100), oklahoma: options?.oklahoma === true };
    return deal({ seats: [...seats], house, handNo: 0, dealer: seats[rng.int(2)], scores: record(seats, () => 0) }, rng);
  },
  activeSeats,
  getLegalMoves: legalMoves,
  applyMove,
  projectView(st, seat) {
    // Named one by one, so nothing added to the state is shown by accident.
    const { seats, house, phase, handNo, dealer, turn, limit, taken, turns, known, knock, result, ready, scores, zones: z } = st;
    return {
      seats, house, phase, handNo, dealer, turn, limit, taken, turns, known, knock, result, ready, scores,
      hand: seat !== null && seats.includes(seat) ? [...z[H(seat)]].sort(bySuit) : [],
      handSizes: record(seats, (s) => z[H(s)].length),
      stock: z.stock.length,
      pile: z.pile,
      laid: z.laid,
    };
  },
  /** Hands the bot its own seat's view, never the state, so it cannot see the other hand or the stock. */
  computeBotMove: (st, seat, rng, difficulty: BotDifficulty = 'normal') => chooseMove(gin.projectView(st, seat), seat, legalMoves(st, seat), rng, difficulty),
  handleAbandon: (st) => st,
  outcome(st): Outcome | null {
    if (st.phase !== 'over') return null;
    return { winners: [st.result!.winner!], scores: st.scores };
  },
  secretsFor: (st, viewer) => [...st.zones.stock, ...st.seats.filter((s) => s !== viewer).flatMap((s) => (shown(st, s) ? [] : st.zones[H(s)].filter((c) => !st.known[s].includes(c))))],
};

/** Whether this hand lies face up: a knocker's from the knock on, and both once a knock has been counted. In a void hand nobody shows theirs. */
const shown = (st: State, seat: string) => st.knock !== null && (st.knock.seat === seat || st.result !== null);

export default gin;
