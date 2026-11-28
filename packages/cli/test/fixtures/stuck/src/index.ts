// A game nobody can move in and that never ends: bots must report a deadlock.
import type { Game } from '@boardgamecommons/core';

const game: Game<{}, { kind: 'none' }, {}> = {
  id: 'stuck',
  name: 'Stuck fixture',
  minSeats: 2,
  maxSeats: 2,
  setup: () => ({}),
  activeSeats: () => ['s0'],
  getLegalMoves: () => [],
  applyMove: () => ({ ok: false, error: 'Nothing can be played.' }),
  projectView: () => ({}),
  computeBotMove: () => ({ kind: 'none' }),
  handleAbandon: (s) => s,
  outcome: () => null,
};

export default game;
