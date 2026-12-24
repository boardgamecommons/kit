// The two pairs, and what a hand is worth. The rules, the bots and the table share it.

/** Seats take turns: the first and third are Gold. */
export const TEAMS = ['Gold', 'Silver'] as const;
export type Team = (typeof TEAMS)[number];

/** The other suit of the same colour: its jack is the left bower, the second highest trump. */
export const SISTER: Record<string, string> = { C: 'S', S: 'C', D: 'H', H: 'D' };

/** What the pair that named trumps scores for `taken` of the five tricks. Below nothing is what the other pair scores for stopping them. */
export function handPoints(taken: number, alone: boolean): number {
  if (taken < 3) return -2;
  return taken < 5 ? 1 : alone ? 4 : 2;
}
