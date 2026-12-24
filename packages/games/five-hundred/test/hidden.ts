import { createRng } from '@boardgamecommons/core';
import { packFor, type State } from '../src/index.ts';

const isOpen = (st: State) => st.phase === 'play' && st.bid === 'open-misere' && st.tricksDone > 0;

/** Every card `viewer` has no way to see: all but their own, those played, those they laid away and a hand that lies open. */
export function unseen(st: State, viewer: string | null): string[] {
  const seen = [
    ...st.zones.trick,
    ...st.seats.flatMap((s) => st.zones[`won:${s}`]),
    ...(viewer === null ? [] : st.zones[`hand:${viewer}`]),
    ...(viewer !== null && viewer === st.bidder ? st.zones.laid : []),
    ...(isOpen(st) ? st.zones[`hand:${st.bidder}`] : []),
  ];
  return packFor(st.seats.length).filter((c) => !seen.includes(c)).sort();
}

/** The same table to `viewer`, with every card they can't see dealt out again: the other hands, the kitty and the cards laid away. A bidder's hand
 * that lies open stays as it is, and so do the cards in `keep`. */
export function redealt(st: State, viewer: string | null, seed: string, keep: readonly string[] = []): State {
  const open = isOpen(st);
  const hidden = [...st.seats.filter((s) => s !== viewer && !(open && s === st.bidder)).map((s) => `hand:${s}`), 'kitty', ...(viewer !== null && viewer === st.bidder ? [] : ['laid'])];
  const pool = createRng(seed).shuffle(hidden.flatMap((z) => st.zones[z]).filter((c) => !keep.includes(c)));
  const zones = { ...st.zones };
  for (const z of hidden) zones[z] = st.zones[z].map((c) => (keep.includes(c) ? c : pool.pop()!));
  // Which cards came from the kitty is the bidder's to know. Any three of the hand would look the same to the rest.
  const picked = viewer !== null && viewer === st.bidder ? st.picked : st.picked.map((_, i) => zones[`hand:${st.bidder}`][i]);
  return { ...st, zones, picked };
}
