// A two-seat game whose UI is laid out for the viewport (ADR 0005 (b)5): the shell must give it the whole play area.
import type { Game } from '@boardgamecommons/core';

type State = { turn: number; seats: string[] };
type Move = { kind: 'next' };

const game: Game<State, Move, State> = {
  id: 'fullscreen',
  name: 'Full-viewport fixture',
  minSeats: 2,
  maxSeats: 2,
  setup: ({ seats }) => ({ turn: 0, seats: [...seats] }),
  activeSeats: (s) => (s.turn >= 10 ? [] : [s.seats[s.turn % 2]]),
  getLegalMoves: () => [{ kind: 'next' }],
  applyMove: (s) => ({ ok: true, state: { ...s, turn: s.turn + 1 }, events: [{ type: 'next' }] }),
  projectView: (s) => s,
  computeBotMove: () => ({ kind: 'next' }),
  handleAbandon: (s) => s,
  outcome: (s) => (s.turn >= 10 ? { winners: [] } : null),
  secretsFor: () => [],
};

export default game;
