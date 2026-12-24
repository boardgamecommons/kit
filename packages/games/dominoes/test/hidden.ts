// The same table with every tile a player can't see dealt out again, for the tests that prove a view or a bot gives nothing away.
import { createRng } from '@boardgamecommons/core';
import type { State } from '../src/index.ts';

/** Swaps the other hands, a partner's included, and the boneyard. The numbers a player has shown they lack are not kept to on purpose: nothing a
 * viewer is sent may depend on the tiles themselves, whether or not they could be so. */
export function redealt(st: State, viewer: string | null, seed: string, turnedUp = false): State {
  // Tiles turned up at the end of a hand are no secret, and only the boneyard is.
  const others = turnedUp ? [] : st.seats.filter((s) => s !== viewer);
  const pool = createRng(seed).shuffle([...others.flatMap((s) => st.hands[s]), ...st.yard]);
  const hands = { ...st.hands };
  for (const s of others) hands[s] = pool.splice(0, st.hands[s].length);
  // Only the leader may know which tile must begin.
  const must = st.must !== null && others.includes(st.leader) ? hands[st.leader][0] : st.must;
  return { ...st, hands, yard: pool, must };
}
