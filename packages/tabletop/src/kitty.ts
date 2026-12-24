// A kitty: cards set aside in the deal, that the winner of the auction picks up and then discards to. Also called the skat, the widow or the blind.
import type { SeatId } from '@boardgamecommons/core';

export const kitty = {
  /** What `viewer` may see of the kitty, for `projectView`: everything for its owner, and nothing for anyone else, a spectator included. The
   * owner is null until somebody has won it. Everyone may know how many cards it holds. */
  seen: (cards: readonly string[], owner: SeatId | null, viewer: SeatId | null): string[] => (owner !== null && owner === viewer ? [...cards] : []),
  /** The hand and the kitty after laying `cards` away, or null when they are not `size` cards out of this hand. */
  discard: (hand: readonly string[], cards: readonly string[], size: number): { hand: string[]; kitty: string[] } | null => {
    if (cards.length !== size) return null;
    const left = [...hand];
    for (const c of cards) {
      const i = left.indexOf(c);
      if (i < 0) return null;
      left.splice(i, 1);
    }
    return { hand: left, kitty: [...cards] };
  },
};
