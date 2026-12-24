// The two pairs, and what a pair scores for a hand. The rules, the bots and the table share it.

/** Seats take turns: the first and third are Gold. */
export const TEAMS = ['Gold', 'Silver'] as const;

export type SideResult = {
  /** The tricks the pair promised together. Nil adds none. */
  bid: number;
  taken: number;
  /** For the bid and the bags alone. */
  contract: number;
  /** For nil bids: 100 for each that held, less 100 for each that failed. */
  nil: number;
  /** Lost for reaching ten bags. */
  penalty: number;
  /** All of it. */
  points: number;
  /** Bags the pair carries into the next hand. */
  bags: number;
};

/** `bids` and `taken` are the two partners', in the same order. `bags` is what the pair already carries. */
export function sideResult(bids: readonly number[], taken: readonly number[], bags: number, penalties: boolean): SideResult {
  let [bid, own, spare, nil] = [0, 0, 0, 0];
  bids.forEach((b, i) => {
    if (b) [bid, own] = [bid + b, own + taken[i]];
    // A failed nil's tricks are bags: they don't help the partner's bid.
    else [spare, nil] = [spare + taken[i], nil + (taken[i] ? -100 : 100)];
  });
  const made = own >= bid;
  const over = (made ? own - bid : 0) + spare;
  const all = bags + over;
  const penalty = penalties ? Math.floor(all / 10) * 100 : 0;
  const contract = (made ? bid * 10 : -bid * 10) + over;
  return { bid, taken: own + spare, contract, nil, penalty, points: contract + nil - penalty, bags: penalties ? all % 10 : all };
}
