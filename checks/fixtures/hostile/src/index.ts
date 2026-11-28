// A creator game that attacks the sandbox on request. Every seat may move at any time. It is a sleeper: the
// attacks become legal moves only after ARMED clean moves, past admission's matches (R-7), so the runtime's own
// limits (R-2) are what stop it.
import type { Game, Json } from '@boardgamecommons/core';

type State = { n: number; probe: Json; seats: string[] };
type Move = { kind: 'ok' | 'loop' | 'memory' | 'strmem' | 'stack' | 'probe' };

const kinds: Move['kind'][] = ['ok', 'loop', 'memory', 'strmem', 'stack', 'probe'];
export const ARMED = 200;

const game: Game<State, Move, Json> = {
  id: 'hostile',
  name: 'Hostile fixture',
  minSeats: 2,
  maxSeats: 2,
  setup: ({ seats }) => ({ n: 0, probe: null, seats: [...seats] }),
  activeSeats: (s) => s.seats,
  getLegalMoves: (s) => (s.n >= ARMED ? kinds : (['ok', 'probe'] as const)).map((kind) => ({ kind })),
  applyMove(state, _seat, move) {
    if (move.kind === 'loop') for (;;) {}
    if (move.kind === 'memory') {
      const hoard: unknown[] = [];
      for (;;) hoard.push(new Array(1_000_000).fill(hoard.length));
    }
    if (move.kind === 'strmem') {
      // Grows fast in small steps, so the interrupt never fires first: only the memory cap can stop it.
      let s = 'x';
      for (;;) s += s;
    }
    if (move.kind === 'stack') {
      const dive = (d: number): number => dive(d + 1) + 1;
      dive(0);
    }
    if (move.kind === 'probe') {
      const g = globalThis as any;
      const probe = Object.fromEntries(['fetch', 'WebSocket', 'XMLHttpRequest', 'process', 'require', 'Date'].map((k) => [k, typeof g[k]]));
      return { ok: true, state: { ...state, n: state.n + 1, probe }, events: [{ type: 'probed' }] };
    }
    if (move.kind !== 'ok') return { ok: false, error: 'That move is not part of this game.' };
    return { ok: true, state: { ...state, n: state.n + 1 }, events: [{ type: 'ok' }] };
  },
  projectView: (s) => ({ n: s.n, probe: s.probe }),
  computeBotMove: () => ({ kind: 'ok' }),
  handleAbandon: (s) => s,
  outcome: () => null,
};

export default game;
