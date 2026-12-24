import type { BotDifficulty, Rng } from '@boardgamecommons/core';
import type { Play } from '@boardgamecommons/tabletop';
import type { Move, View } from './index.ts';

/** What a bot is given: its own seat's view, and this hand's finished tricks, each in play order. */
export type Seen = View & { tricks: Play[][] };

/** A move for `seat` from what it can see. `legal` is what it may do now. */
export function chooseMove(_v: Seen, _seat: string, legal: Move[], rng: Rng, _difficulty: BotDifficulty): Move {
  return legal[rng.int(legal.length)];
}
