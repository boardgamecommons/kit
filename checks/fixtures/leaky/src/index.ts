// A game whose projectView leaks every seat's secret to everyone. The fuzzer must catch it.
import type { Game } from '@boardgamecommons/core';

type State = { secrets: Record<string, string>; turn: number; seats: string[] };
type Move = { kind: 'next' };

const game: Game<State, Move, State> = {
  id: 'leaky',
  name: 'Leaky fixture',
  minSeats: 2,
  maxSeats: 2,
  setup: ({ seats, rng }) => ({ secrets: Object.fromEntries(seats.map((s) => [s, `secret-${s}-${rng.int(1e9)}`])), turn: 0, seats: [...seats] }),
  activeSeats: (s) => (s.turn >= 10 ? [] : [s.seats[s.turn % s.seats.length]]),
  getLegalMoves: () => [{ kind: 'next' }],
  applyMove: (s) => ({ ok: true, state: { ...s, turn: s.turn + 1 }, events: [{ type: 'next' }] }),
  projectView: (s) => s, // the bug: should hide other seats' secrets
  computeBotMove: () => ({ kind: 'next' }),
  handleAbandon: (s) => s,
  outcome: (s) => (s.turn >= 10 ? { winners: [] } : null),
  secretsFor: (s, viewer) => s.seats.filter((x) => x !== viewer).map((x) => s.secrets[x]),
};

export default game;
