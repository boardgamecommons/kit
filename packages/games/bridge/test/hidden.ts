import { createRng } from '@boardgamecommons/core';
import { playingCards } from '@boardgamecommons/tabletop';
import type { State } from '../src/index.ts';

export const SEATS = ['s0', 's1', 's2', 's3'];
const dummyOf = (st: State) => (st.phase === 'play' && st.played.length + st.zones.trick.length > 0 ? st.seats[(st.seats.indexOf(st.declarer!) + 2) % 4] : null);
const over = (st: State) => st.phase === 'review' || st.phase === 'over';

/** The hands `viewer` has no way to see: all but their own, and dummy's once it lies open. None once the hand is over. */
const closed = (st: State, viewer: string | null) => (over(st) ? [] : st.seats.filter((s) => s !== viewer && s !== dummyOf(st)).map((s) => `hand:${s}`));
export const unseen = (st: State, viewer: string | null): string[] => closed(st, viewer).flatMap((z) => st.zones[z]).sort();

/** The same table to `viewer`, with every card they can't see dealt out again. The cards in `keep` stay where they are. */
export function redealt(st: State, viewer: string | null, seed: string, keep: readonly string[] = []): State {
  const pool = createRng(seed).shuffle(unseen(st, viewer).filter((c) => !keep.includes(c)));
  const zones = { ...st.zones };
  for (const z of closed(st, viewer)) zones[z] = st.zones[z].map((c) => (keep.includes(c) ? c : pool.pop()!));
  return { ...st, zones };
}

/** A table in play, `declarer` in `bid`, with these cards still in hand. Whatever is missing has been played in tricks nobody asks about. */
export function playing(base: State, bid: string, declarer: string, hands: Record<string, string[]>, over: Partial<State> = {}): State {
  const n = base.seats.indexOf(declarer);
  const calls = [{ seat: declarer, call: bid }, ...[1, 2, 3].map((k) => ({ seat: base.seats[(n + k) % 4], call: 'pass' }))];
  const zones: State['zones'] = { trick: [], ...Object.fromEntries(base.seats.map((s) => [`hand:${s}`, hands[s] ?? []])) };
  return { ...base, phase: 'play', calls, contract: { bid, doubled: 1 }, declarer, leader: base.seats[(n + 1) % 4], ...over, zones };
}
export const PACK = playingCards.ids;
