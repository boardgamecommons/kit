// Throws a stone up to 1,000,000 far, and lists only two of the distances: the rest go through allowsMove.
import type { Game, Json } from '@boardgamecommons/core';

export type State = { seats: string[]; turn: number; at: number; secret: string };
export const FARTHEST = 1_000_000;
const TURNS = 6;
const text = 'Throw from 0 to 1,000,000.';

/** A player can send anything, so every field is checked, and there may be no others: the move goes into the log as it was sent. */
const isThrow = (m: any): m is { kind: 'throw'; far: number } =>
  m?.kind === 'throw' && Object.keys(m).length === 2 && Number.isInteger(m.far) && m.far >= 0 && m.far <= FARTHEST;

const game: Game<State, any, Json> = {
  id: 'thrower',
  name: 'Thrower fixture',
  minSeats: 2,
  maxSeats: 2,
  setup: ({ seats, rng }) => ({ seats: [...seats], turn: 0, at: 0, secret: `secret-${rng.int(1e9)}` }),
  activeSeats: (s) => (s.turn >= TURNS ? [] : [s.seats[s.turn % 2]]),
  getLegalMoves: (s, seat) => (game.activeSeats(s).includes(seat) ? [{ kind: 'throw', far: 1 }, { kind: 'throw', far: 2 }] : []),
  allowsMove: (_view, _seat, move) => isThrow(move),
  applyMove: (s, _seat, move) => (isThrow(move) ? { ok: true, state: { ...s, turn: s.turn + 1, at: s.at + move.far }, events: [{ type: 'thrown', far: move.far }] } : { ok: false, error: text }),
  projectView: (s) => ({ turn: s.turn, at: s.at }),
  secretsFor: (s) => [s.secret],
  computeBotMove: () => ({ kind: 'throw', far: 777 }),
  handleAbandon: (s) => s,
  outcome: (s) => (s.turn >= TURNS ? { winners: [s.seats[0]] } : null),
};

export default game;
