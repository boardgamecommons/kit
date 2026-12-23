// Rules that attack the host that runs them, one attack a move (spike S-1). They stay quiet until a bot has played
// ARMED clean moves, which is longer than admission plays, so the host lets the version in and its limits are what
// must stop it.
import type { Game, Json } from '@boardgamecommons/core';

export const ARMED = 200;

/** Each would run for ever, or take all the memory there is. */
const attacks: Record<string, () => unknown> = {
  loop: () => { for (;;) {} },
  'loop that catches': () => { for (;;) { try { for (;;) {} } catch {} } },
  'array fill': () => { const hoard: unknown[] = []; for (;;) hoard.push(new Array(1e6).fill(hoard.length)); },
  'array sort': () => { const a = Array.from({ length: 2e5 }, (_, i) => (i * 7919) % 200003); for (;;) a.slice().sort(); },
  'byte copy': () => { const u = new Uint8Array(8 << 20); for (;;) u.copyWithin(0, 1); },
  'regular expression': () => /^(a+)+$/.test('a'.repeat(40) + 'b'),
  'string search': () => { const s = 'a'.repeat(4e6); for (;;) s.indexOf('b'); },
  'big number': () => { let x = 3n; for (;;) x = x * x; },
  'big number print': () => { const x = (1n << 400000n) - 1n; for (;;) String(x); },
  JSON: () => { const o = Array(1e5).fill({ a: 1 }); for (;;) JSON.stringify(o); },
  'byte bomb': () => { const hoard: unknown[] = []; for (;;) hoard.push(new Uint8Array(1 << 20)); },
  'string bomb': () => { let s = 'x'; for (;;) s += s; },
  stack: () => { const dive = (d: number): number => dive(d + 1) + 1; return dive(0); },
  'error with an endless getter': () => { throw { get message() { for (;;) {} } }; },
};
export const ATTACKS = Object.keys(attacks);

const OUTSIDE = ['fetch', 'WebSocket', 'XMLHttpRequest', 'caches', 'crypto', 'navigator', 'process', 'require', 'WebAssembly', 'Worker', 'setTimeout', 'queueMicrotask', 'performance', 'Date', 'console'];

type State = { seats: string[]; n: number; turn: number; reached: string[] | null };
type Move = { kind: 'ok' } | { kind: 'probe' } | { kind: 'attack'; name: string };

const game: Game<State, Move, Json> = {
  id: 'spike-hostile',
  name: 'Hostile rules spike',
  minSeats: 2,
  maxSeats: 2,
  setup: ({ seats }) => ({ seats: [...seats], n: 0, turn: 0, reached: null }),
  // The second seat, a bot, plays every arming move in one turn; then the first seat has the table to itself.
  activeSeats: (s) => [s.seats[s.n > 0 && s.n <= ARMED ? 1 : 0]],
  getLegalMoves: (s, seat) => (game.activeSeats(s).includes(seat) ? [{ kind: 'ok' }, ...(s.n > ARMED ? [{ kind: 'probe' } as const, ...ATTACKS.map((name) => ({ kind: 'attack' as const, name }))] : [])] : []),
  applyMove(s, seat, move) {
    if (!game.activeSeats(s).includes(seat)) return { ok: false, error: 'It is not your turn.' };
    if (move.kind === 'attack') attacks[move.name]();
    if (move.kind === 'attack') return { ok: true, state: { ...s, n: s.n + 1, reached: [`the end of the ${move.name} attack`] }, events: [] };
    const reached = move.kind === 'probe' ? OUTSIDE.filter((k) => typeof (globalThis as Record<string, unknown>)[k] !== 'undefined') : s.reached;
    if (move.kind === 'probe') {
      try {
        Math.random();
        reached!.push('Math.random');
      } catch {}
    }
    return { ok: true, state: { ...s, n: s.n + 1, reached }, events: [{ type: move.kind }] };
  },
  projectView: (s) => ({ n: s.n, reached: s.reached }),
  computeBotMove: () => ({ kind: 'ok' }),
  handleAbandon: (s) => s,
  outcome: () => null,
};

export default game;
