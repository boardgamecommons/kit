// What a hand of Dominoes is worth, and who plays for whom. The rules, the bots and the table share it.

export type Rules = 'draw' | 'block' | 'fives';
/** The pairs, by the name players read. The first and third seats are Gold. */
export const TEAMS = ['Gold', 'Silver'] as const;
/** Tiles that always stay in the boneyard, so nobody ever knows every tile. */
export const KEPT = 2;

/** To the nearest five, as Fives counts the pips left at the end of a hand. */
export const toFive = (n: number): number => Math.round(n / 5) * 5;

/** What the open ends score in Fives. */
export const scoreEnds = (open: number): number => (open % 5 ? 0 : open);

/** How many tiles each player is dealt. */
export function handSize(players: number, set: number, pairs: boolean): number {
  if (set === 9) return pairs ? 10 : players === 2 ? 9 : 7;
  return pairs || players === 2 ? 7 : 5;
}

/** Which side wins a hand and what it scores, from the pips each side has left. `out` is the side that played its last tile, or null when nobody
 * can go on: then the side with the fewest pips wins the difference, and nobody does when two are level. */
export function settle(pips: Record<string, number>, out: string | null, rules: Rules): { side: string | null; points: number } {
  const total = Object.values(pips).reduce((a, b) => a + b, 0);
  const least = Math.min(...Object.values(pips));
  const lightest = Object.keys(pips).filter((s) => pips[s] === least);
  const side = out ?? (lightest.length === 1 ? lightest[0] : null);
  if (side === null) return { side, points: 0 };
  // Partners' own pips never count against those of the other pair when one of them goes out.
  const points = total - pips[side] - (out === null ? pips[side] : 0);
  return { side, points: rules === 'fives' ? toFive(points) : points };
}
