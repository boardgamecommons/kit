import { createRng } from '@boardgamecommons/core';
import type { State } from '../src/index.ts';

/** The same table to `viewer`, with every card they can't see dealt out again: the other hands, the kitty and the cards laid away. A bidder's hand
 * that lies open stays as it is. */
export function redealt(st: State, viewer: string | null, seed: string): State {
  const open = st.phase === 'play' && st.bid === 'open-misere' && st.tricksDone > 0;
  const hidden = [...st.seats.filter((s) => s !== viewer && !(open && s === st.bidder)).map((s) => `hand:${s}`), 'kitty', ...(viewer !== null && viewer === st.bidder ? [] : ['laid'])];
  const pool = createRng(seed).shuffle(hidden.flatMap((z) => st.zones[z]));
  const zones = { ...st.zones };
  for (const z of hidden) zones[z] = st.zones[z].map(() => pool.pop()!);
  // Which cards came from the kitty is the bidder's to know. Any three of the hand would look the same to the rest.
  const picked = viewer !== null && viewer === st.bidder ? st.picked : st.picked.map((_, i) => zones[`hand:${st.bidder}`][i]);
  return { ...st, zones, picked };
}
