// Counts to a length. Clean on its own options, and leaks its seed-made secret only at a short game with open hands.
import type { Game, Json } from '@boardgamecommons/core';

type State = { left: number; open: boolean; short: boolean; secret: string; seats: string[] };

const game: Game<State, string, Json> = {
  id: 'options',
  name: 'Options fixture',
  minSeats: 2,
  maxSeats: 3,
  options: [
    { id: 'length', label: 'Length', kind: 'choice', choices: [{ value: 'short', label: 'Short' }, { value: 'long', label: 'Long' }], default: 'long' },
    { id: 'open', label: 'Open hands', kind: 'switch', default: false, seats: [2] },
  ],
  setup: ({ seats, options, rng }) => {
    const short = options?.length === 'short';
    return { left: short ? 2 : 6, short, open: options?.open === true, secret: `secret-${rng.int(1_000_000) + 1_000_000}`, seats: [...seats] };
  },
  activeSeats: (s) => (s.left ? [s.seats[s.left % s.seats.length]] : []),
  getLegalMoves: (s) => (s.left ? ['go'] : []),
  applyMove: (s) => ({ ok: true, state: { ...s, left: s.left - 1 }, events: [] }),
  projectView: (s) => ({ left: s.left, shown: s.open && s.short ? s.secret : null }),
  computeBotMove: () => 'go',
  handleAbandon: (s) => s,
  outcome: (s) => (s.left ? null : { winners: [s.seats[0]] }),
  secretsFor: (s) => [s.secret],
};

export default game;
