// How big each hand is, and what a player scores for one. The rules, the bots and the table share it.
export type Order = 'both' | 'down' | 'up';
export type Scoring = 'exact' | 'tricks' | 'misses';

/** The cards dealt in each hand of the match. The pack always leaves one over, to turn up for trumps. */
export function handSizes(order: Order, most: number, players: number): number[] {
  const top = Math.min(most, Math.floor(51 / players));
  const up = Array.from({ length: top }, (_, i) => i + 1);
  const down = [...up].reverse();
  return order === 'up' ? up : order === 'down' ? down : [...down, ...up.slice(1)];
}

/** What a bid is worth once the tricks are counted. */
export function points(bid: number, taken: number, scoring: Scoring): number {
  if (bid === taken) return 10 + bid;
  return scoring === 'exact' ? 0 : scoring === 'tricks' ? taken : -Math.abs(bid - taken);
}
