// The same table with every card a player can't see dealt out again, for the tests that prove a view or a bot gives nothing away.
import { createRng } from '@boardgamecommons/core';
import type { State } from '../src/index.ts';

/** Whose cards lie face up, and which cards everyone saw a player take. Worked out from the public story of the hand, apart from the game's own list on purpose. */
export function unseenBy(st: State, viewer: string | null): { zone: string; cards: string[] }[] {
  const up = (seat: string) => seat === viewer || (st.knock !== null && (st.knock.seat === seat || st.result !== null));
  const taken = (seat: string) => {
    const held = new Set<string>();
    for (const t of st.turns) {
      if (t.seat !== seat) continue;
      if (t.took) held.add(t.offered!);
      if (t.threw) held.delete(t.threw);
    }
    return held;
  };
  return [
    { zone: 'stock', cards: st.zones.stock },
    ...st.seats.filter((s) => !up(s)).map((s) => ({ zone: `hand:${s}`, cards: st.zones[`hand:${s}`].filter((c) => !taken(s).has(c)) })),
  ];
}

export function redealt(st: State, viewer: string | null, seed: string): State {
  const hidden = unseenBy(st, viewer);
  const pool = createRng(seed).shuffle(hidden.flatMap((h) => h.cards));
  const zones = { ...st.zones };
  for (const { zone, cards } of hidden) zones[zone] = [...zones[zone].filter((c) => !cards.includes(c)), ...pool.splice(0, cards.length)];
  return { ...st, zones };
}
