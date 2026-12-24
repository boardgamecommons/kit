// A card game whose refusals and faults say what every player holds, as a careless creator's might. Players at the table
// see those words already; the host's log must not (boardgamecommons#100). Like hostile, it starts only after ARMED moves,
// past admission's matches (R-7).
import type { Game, Json } from '@boardgamecommons/core';

type State = { n: number; blind?: boolean; seats: string[]; hands: Record<string, string[]> };
type Move = { kind: 'ok' | 'refuse' | 'throw' | 'blind' };

export const ARMED = 200;
export const CARDS = Array.from({ length: 24 }, (_, i) => `lantern-${i}-moth`);

const armed = (s: State) => s.n >= ARMED;
/** Shaped like the end of a stack trace, so a log that keeps "the lines that start with at" keeps the cards. */
const blurt = (s: State) => `${Object.entries(s.hands).map(([seat, hand]) => `${seat} holds ${hand.join(' ')}`).join('\n    at ')}\n    at ${s.hands.s0[0]} (rules.js:1:1)`;

const game: Game<State, Move, Json> = {
  id: 'blurting',
  name: 'Blurting fixture',
  minSeats: 3,
  maxSeats: 3,
  setup({ seats, rng }) {
    const deck = rng.shuffle([...CARDS]);
    return { n: 0, seats: [...seats], hands: Object.fromEntries(seats.map((s, i) => [s, deck.slice(i * 8, i * 8 + 8)])) };
  },
  // The last seat is the bot's. It has nothing to do until the rules start to fail.
  activeSeats: (s) => (armed(s) ? s.seats : s.seats.slice(0, 2)),
  getLegalMoves: (s) => (armed(s) ? (['ok', 'refuse', 'throw', 'blind'] as const) : (['ok'] as const)).map((kind) => ({ kind })),
  applyMove(state, _seat, move) {
    if (move.kind === 'throw') throw new Error(blurt(state));
    if (move.kind === 'refuse') return { ok: false, error: blurt(state) };
    // From here on nobody can be shown the table: every view of it throws.
    return { ok: true, state: { ...state, n: state.n + 1, ...(move.kind === 'blind' ? { blind: true } : {}) }, events: [{ type: 'ok' }] };
  },
  projectView(s, seat) {
    if (s.blind) throw new Error(blurt(s));
    return { n: s.n, hand: seat ? s.hands[seat] : [] };
  },
  computeBotMove(state) {
    if (armed(state)) throw new Error(blurt(state));
    return { kind: 'ok' };
  },
  handleAbandon: (s) => s,
  outcome: () => null,
  secretsFor: (s, viewer) => Object.entries(s.hands).flatMap(([seat, hand]) => (seat === viewer ? [] : hand)),
};

export default game;
