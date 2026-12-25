// Millrace: one to four millers against the weather. Every card is rain on its back and a gate on its face. Everyone sees what rain you
// hold, and nobody sees what you can do about it. Pure rules: state is plain JSON.
import type { Game, GameEvent, GameOption, MoveResult, Outcome, Rng, SeatId } from '@boardgamecommons/core';
import { chooseMove } from './bot.ts';
import { deal, type Card } from './deal.ts';
import { LEVELS, SCENARIOS } from './scenarios.ts';
import { HAND, due, front, HEAP, LETTERS, ROUNDS, run, sum, WIND, type Back, type Order, type Turn, type Use } from './valley.ts';

const OPTIONS: GameOption[] = [
  { id: 'valley', label: 'Valley', kind: 'range', min: 1, max: SCENARIOS.length, default: 1 },
  { id: 'level', label: 'Level', kind: 'range', min: 1, max: LEVELS.length, default: 1 },
];

/** A card in a hand. `n` names it to everyone and says nothing about its face; `face` is `C3.17`: gate Cedar, by 3, on card 17. */
export type Held = Back & { n: number; face: string | null; /** Turned round by a lantern, for everyone to read. */ shown?: true };
/** A card laid this round. Only the player who laid it knows whether it is a `bag` until the round is played, or its `face` unless a lantern has shown it. */
export type Laid = Held & { seat: string; /** Used to fill a sandbag, so its gate stays shut. */ bag: boolean | null };
export type Played = Turn & { round: number; /** The ponds before the rain. */ was: number[]; cards: (Laid & { face: string; bag: boolean })[]; /** Sandbags filled, and used. */ added: number; used: number };
export type Move = { kind: 'lay'; card: number; use: Use } | { kind: 'show'; card: number };
export type Phase = 'lay' | 'won' | 'lost';
export type State = {
  valley: number;
  level: number;
  seats: string[];
  round: number;
  phase: Phase;
  /** Why it was lost: more water than sandbags, or more orders than rounds. */
  end: 'flood' | 'time' | null;
  levels: number[];
  orders: Order[][];
  /** How many orders each mill has filled. */
  done: number[];
  bags: number;
  lanterns: number;
  hands: { [seat: string]: Held[] };
  piles: { [seat: string]: Held[] };
  /** What the wind will lay, a card a round, with one or three players. Everyone sees the back of the next. */
  wind: Held[];
  laid: Laid[];
  last: Played | null;
};
export type View = Omit<State, 'piles'> & { /** Cards each player has still to draw. */ left: { [seat: string]: number } };

const fail = (error: string): MoveResult<State> => ({ ok: false, error });

/** A new game, and the line that proves it can be won. The rules keep only the game. */
export function dealt(seats: readonly SeatId[], valley: number, level: number, rng: Rng): { state: State; line: Move[][][] } {
  const sc = SCENARIOS[valley - 1];
  const lv = LEVELS[level - 1];
  const d = deal(sc, lv, seats.length, rng);
  const all = [...d.piles.flat(), ...d.wind];
  // Numbers are drawn at random, so a card's number tells nobody what is on it.
  const numbers = rng.shuffle(all.map((_, i) => i + 1));
  const held = new Map<Card, Held>(all.map((c, i) => [c, { n: numbers[i], on: c.on, rain: c.rain, face: `${LETTERS[c.gate]}${c.open}.${numbers[i]}` }]));
  const pileOf = (i: number) => d.piles[i].map((c) => held.get(c)!);
  const size = HAND[seats.length];
  const state: State = {
    valley, level, seats: [...seats], round: 1, phase: 'lay', end: null,
    levels: [...sc.start], orders: d.orders, done: sc.banks.map(() => 0),
    bags: lv.bags, lanterns: seats.length === 1 ? 0 : (sc.lanterns ?? lv.lanterns),
    hands: Object.fromEntries(seats.map((s, i) => [s, pileOf(i).slice(0, size)])),
    piles: Object.fromEntries(seats.map((s, i) => [s, pileOf(i).slice(size)])),
    wind: d.wind.map((c) => held.get(c)!), laid: [], last: null,
  };
  return { state, line: d.line.map((round) => round.map((cards) => cards.map((c): Move => ({ kind: 'lay', card: held.get(c)!.n, use: 'open' })))) };
}

/** Everyone has laid: turn the cards over, let the rain fall, open the gates, and see what is left of the valley. */
function play(st: State, events: GameEvent[]): State {
  const sc = SCENARIOS[st.valley - 1];
  const [rain, open] = [sc.banks.map(() => 0), sc.banks.map(() => 0)];
  let added = 0;
  const cards = [...st.laid, ...st.wind.slice(0, 1).map((c): Laid => ({ ...c, seat: WIND, bag: false }))] as Played['cards'];
  for (const c of cards) {
    rain[c.on] += c.rain;
    const f = front(c.face);
    if (c.bag) added++;
    else open[f.gate] += f.open;
  }
  const turn = run(sc, st.levels, rain, open, st.orders.map((o, i) => o[st.done[i]]));
  const spilt = sum(turn.spills);
  const stock = Math.min(HEAP, st.bags + added);
  const bags = Math.max(0, stock - spilt);
  const done = st.done.map((d, i) => d + Number(turn.filled.includes(i)));
  const flooded = spilt > stock;
  const last: Played = { ...turn, round: st.round, was: st.levels, cards, added: stock - st.bags, used: Math.min(spilt, stock) };
  events.push({ type: 'millrace.round', round: st.round, flows: turn.flows, spills: turn.spills, filled: turn.filled, bags, cards: cards.map((c) => ({ seat: c.seat, ...front(c.face), bag: c.bag })) });
  const left = st.orders.map((o, i) => o.length - done[i]);
  const won = !flooded && left.every((n) => n === 0);
  const late = !won && left.some((n) => n > ROUNDS - st.round);
  if (won || flooded || late) {
    const end = won ? null : flooded ? 'flood' : 'time';
    events.push({ type: 'millrace.over', won, end, round: st.round, left: sum(left) });
    return { ...st, phase: won ? 'won' : 'lost', end, levels: turn.levels, done, bags, wind: st.wind.slice(1), laid: [], last };
  }
  // Everyone draws back up, one card for each they laid.
  const hands: State['hands'] = {};
  const piles: State['piles'] = {};
  for (const s of st.seats) {
    const n = st.laid.filter((c) => c.seat === s).length;
    hands[s] = [...st.hands[s], ...st.piles[s].slice(0, n)];
    piles[s] = st.piles[s].slice(n);
  }
  return { ...st, round: st.round + 1, levels: turn.levels, done, bags, hands, piles, wind: st.wind.slice(1), laid: [], last };
}

function legalMoves(st: State, seat: SeatId): Move[] {
  if (due(st, seat) < 1) return [];
  const hand = st.hands[seat];
  return [
    ...hand.flatMap((c): Move[] => [{ kind: 'lay', card: c.n, use: 'open' }, { kind: 'lay', card: c.n, use: 'bag' }]),
    ...(st.lanterns ? hand.filter((c) => !c.shown).map((c): Move => ({ kind: 'show', card: c.n })) : []),
  ];
}

// Every move tells the others something: the rain on the card you lay, or the face of one you light. So none can be taken back.
function applyMove(st: State, seat: SeatId, move: Move): MoveResult<State> {
  if (st.phase !== 'lay') return fail('The game is over.');
  if (!st.seats.includes(seat)) return fail('You are not seated at this table.');
  const m = (move ?? {}) as { kind?: unknown; card?: unknown; use?: unknown };
  if (m.kind !== 'lay' && m.kind !== 'show') return fail('Lay a card, or light a lantern.');
  if (due(st, seat) < 1) return fail('You have laid your cards for this round.');
  const card = st.hands[seat].find((c) => c.n === m.card);
  if (!card) return fail('That card is not in your hand.');
  if (m.kind === 'show') {
    if (!st.lanterns) return fail('There are no lanterns left.');
    if (card.shown) return fail('Everyone can see that card already.');
    const hands = { ...st.hands, [seat]: st.hands[seat].map((c) => (c.n === card.n ? { ...c, shown: true as const } : c)) };
    return { ok: true, state: { ...st, hands, lanterns: st.lanterns - 1 }, events: [{ type: 'millrace.show', seat, ...front(card.face!) }], reveal: true };
  }
  if (m.use !== 'open' && m.use !== 'bag') return fail('Open its gate, or fill a sandbag with it.');
  const next: State = {
    ...st,
    hands: { ...st.hands, [seat]: st.hands[seat].filter((c) => c.n !== card.n) },
    laid: [...st.laid, { ...card, seat, bag: m.use === 'bag' }],
  };
  const events: GameEvent[] = [{ type: 'millrace.lay', seat, on: card.on, rain: card.rain }];
  if (next.seats.some((s) => due(next, s) > 0)) return { ok: true, state: next, events, reveal: true };
  return { ok: true, state: play(next, events), events, reveal: true };
}

/** The cards `viewer` can't read, as the names of their faces. */
const unread = (st: State, viewer: SeatId | null): string[] => [
  ...st.seats.filter((s) => s !== viewer).flatMap((s) => st.hands[s].filter((c) => !c.shown).map((c) => c.face!)),
  ...st.laid.filter((c) => c.seat !== viewer && !c.shown).map((c) => c.face!),
];

const millrace: Game<State, Move, View> = {
  id: 'millrace',
  name: 'Millrace',
  minSeats: 1,
  maxSeats: 4,
  options: OPTIONS,
  setup: ({ seats, rng, options }) => {
    if (seats.length < 1 || seats.length > 4) throw new Error('Millrace is for 1 to 4 players.');
    return dealt(seats, Number(options?.valley ?? 1), Number(options?.level ?? 1), rng).state;
  },
  activeSeats: (st) => st.seats.filter((s) => due(st, s) > 0),
  phaseKey: (st) => String(st.round),
  getLegalMoves: legalMoves,
  applyMove,
  projectView(st, seat) {
    const { piles, ...open } = st;
    return {
      ...open,
      hands: Object.fromEntries(st.seats.map((s) => [s, st.hands[s].map((c) => (s === seat || c.shown ? c : { ...c, face: null }))])),
      wind: st.wind.slice(0, 1).map((c) => ({ ...c, face: null })),
      laid: st.laid.map((c) => (c.seat === seat ? c : { ...c, face: c.shown ? c.face : null, bag: null })),
      left: Object.fromEntries(st.seats.map((s) => [s, piles[s].length])),
    };
  },
  computeBotMove: (st, seat, rng, difficulty) => chooseMove(millrace.projectView(st, seat), seat, rng, difficulty),
  handleAbandon: (st) => st,
  outcome(st): Outcome | null {
    if (st.phase === 'lay') return null;
    const won = st.phase === 'won';
    return { winners: won ? [...st.seats] : [], together: { won, level: st.level, levels: LEVELS.length } };
  },
  secretsFor: (st, viewer) => [...unread(st, viewer), ...[...Object.values(st.piles).flat(), ...st.wind].map((c) => c.face!)],
  secretAudiences: (st) => Object.fromEntries(st.seats.flatMap((s) => [...st.hands[s], ...st.laid.filter((c) => c.seat === s)].filter((c) => !c.shown).map((c) => [c.face!, [s]]))),
};

export default millrace;
