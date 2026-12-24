import type { BotDifficulty, Rng } from '@boardgamecommons/core';
import type { Play } from '@boardgamecommons/tabletop';
import type { House, Move } from './index.ts';

export type Seen = {
  seats: string[];
  house: House;
  phase: 'bid' | 'play' | 'over';
  /** Cards dealt to each player this hand. */
  size: number;
  /** The card turned up. Its suit is trumps, and nobody holds it. */
  turned: string;
  hand: string[];
  bids: { [seat: string]: number | null };
  trick: Play[];
  /** This hand's finished tricks, each in play order. Every card in them was played face up. */
  tricks: Play[][];
  handSizes: { [seat: string]: number };
  leader: string;
  scores: { [seat: string]: number };
  /** The one bid this seat may not make. */
  barred: number | null;
  /** Hands still to come after this one. */
  handsLeft: number;
};

/** A move for `seat` from what it can see. `legal` is what it may do now. */
export function chooseMove(v: Seen, seat: string, legal: Move[], rng: Rng, difficulty: BotDifficulty): Move {
  return legal[rng.int(legal.length)];
}
