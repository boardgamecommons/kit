// A slow turn hand-off: after the human seat moves, the bot seat makes LAPS moves before the human is due
// again. Each bot move is a sandbox call, so one human move holds the room long enough for a turn alarm to fire.
import type { Game, Json } from '@boardgamecommons/core';

type State = { lap: number; seats: string[] };
// About 2 s of moves on a fast laptop and 10 s on a slow CI runner; the test allows 30.
export const LAPS = 2000;

const game: Game<State, Json, Json> = {
  id: 'relay',
  name: 'Relay fixture',
  minSeats: 2,
  maxSeats: 2,
  setup: ({ seats }) => ({ lap: 0, seats: [...seats] }),
  activeSeats: (s) => [s.seats[s.lap === 0 ? 0 : 1]],
  getLegalMoves: () => ['go'],
  applyMove: (s) => ({ ok: true, state: { ...s, lap: (s.lap + 1) % (LAPS + 1) }, events: [] }),
  projectView: (s) => ({ lap: s.lap }),
  computeBotMove: () => 'go',
  handleAbandon: (s) => s,
  outcome: () => null,
};

export default game;
