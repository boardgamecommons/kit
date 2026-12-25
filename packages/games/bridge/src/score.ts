// The bids and what they score, as in Laws 77 and 78 of duplicate bridge and the laws of rubber bridge. The table imports this file too, so it uses nothing
// from the rules.
export const TEAMS = ['North–South', 'East–West'] as const;
export type Side = (typeof TEAMS)[number];
export const LEVELS = [1, 2, 3, 4, 5, 6, 7] as const;
/** Lowest first. */
export const STRAINS = ['C', 'D', 'H', 'S', 'N'] as const;
export type Strain = (typeof STRAINS)[number];
/** Every bid, lowest first: `1-C` to `7-N`. Named unlike cards, or the leak check takes a bid for a card. */
export const BIDS: readonly string[] = LEVELS.flatMap((l) => STRAINS.map((s) => `${l}-${s}`));
export const isBid = (call: string): boolean => call[1] === '-';
export const levelOf = (bid: string): number => Number(bid[0]);
export const strainOf = (bid: string): Strain => bid[2] as Strain;
/** The suit that is trumps, or null for no trumps. */
export const trumpOf = (bid: string): string | null => (strainOf(bid) === 'N' ? null : strainOf(bid));
export type Doubled = 1 | 2 | 4;
export type Contract = { bid: string; doubled: Doubled };

/** The points for the tricks bid and made. 100 is a game. */
export function trickPoints({ bid, doubled }: Contract): number {
  const [level, strain] = [levelOf(bid), strainOf(bid)];
  return ((strain === 'C' || strain === 'D' ? 20 : 30) * level + (strain === 'N' ? 10 : 0)) * doubled;
}
/** For tricks over the contract, for making it doubled and for a slam. */
function extras(c: Contract, vulnerable: boolean, over: number): number {
  const each = c.doubled === 1 ? (strainOf(c.bid) === 'C' || strainOf(c.bid) === 'D' ? 20 : 30) : 50 * c.doubled * (vulnerable ? 2 : 1);
  const slam = levelOf(c.bid) === 6 ? 500 : levelOf(c.bid) === 7 ? 1000 : 0;
  return over * each + (c.doubled === 1 ? 0 : 25 * c.doubled) + slam * (vulnerable ? 1.5 : 1);
}
/** What the others score when the contract fails by `down` tricks. */
export function penalty(doubled: Doubled, vulnerable: boolean, down: number): number {
  if (doubled === 1) return down * (vulnerable ? 100 : 50);
  // Not vulnerable: 100, 300, 500, then 300 for each trick more. Vulnerable: 200, then 300 for each.
  return (doubled / 2) * (vulnerable ? 300 * down - 100 : down <= 3 ? 200 * down - 100 : 300 * down - 400);
}
/** What declarer's side scores at duplicate for a contract that ends with `taken` tricks. Below nothing, the others score it. */
export function duplicate(c: Contract, vulnerable: boolean, taken: number): number {
  const over = taken - 6 - levelOf(c.bid);
  if (over < 0) return -penalty(c.doubled, vulnerable, -over);
  const points = trickPoints(c);
  return points + extras(c, vulnerable, over) + (points >= 100 ? (vulnerable ? 500 : 300) : 50);
}
/** The same at rubber bridge, where only `below` counts towards a game, and a game is worth nothing until the rubber is won. */
export function rubber(c: Contract, vulnerable: boolean, taken: number): { below: number; above: number; against: number } {
  const over = taken - 6 - levelOf(c.bid);
  return over < 0 ? { below: 0, above: 0, against: penalty(c.doubled, vulnerable, -over) } : { below: trickPoints(c), above: extras(c, vulnerable, over), against: 0 };
}
/** For the high cards one hand was dealt: 150 for the five top trumps, or the four aces without trumps, and 100 for four of the five trumps. */
export function honours(hand: readonly string[], trump: string | null): number {
  if (trump === null) return ['AC', 'AD', 'AH', 'AS'].every((c) => hand.includes(c)) ? 150 : 0;
  const held = ['A', 'K', 'Q', 'J', '10'].filter((r) => hand.includes(r + trump)).length;
  return held === 5 ? 150 : held === 4 ? 100 : 0;
}
/** For two games to one, and for two games to none. */
export const RUBBER = [500, 700] as const;
/** A rubber that nobody has won by now is stopped. */
export const LONGEST = 24;
/** What is left of a rubber that is stopped: 300 for the only side with a game, and 100 for the only side with part of one. */
export const UNFINISHED = { game: 300, part: 100 } as const;
/** Which sides are vulnerable at duplicate, by the number of the hand from 0, as printed on the boards. It comes round after 16. */
export const boardVulnerable = (n: number): Side[] => [[], [TEAMS[0]], [TEAMS[1]], [...TEAMS]][(n + Math.floor(n / 4)) % 4];
