// The valley: ponds in a row down a hill, a gate and a mill below each, and what a round's cards do to them. Pure sums, shared by the rules,
// the deal, the bots and the table.

/** The mills from the top of the hill down. A valley uses the first few. */
export const MILLS = ['Alder', 'Birch', 'Cedar', 'Damson', 'Elder'] as const;
export const LETTERS = ['A', 'B', 'C', 'D', 'E'] as const;

/** What a card does when it is turned over: open gate `gate` by `open`. */
export type Front = { gate: number; open: number };
/** What everyone sees of a card: the rain it brings, and the pond it falls on. */
export type Back = { on: number; rain: number };
export type Use = 'open' | 'bag';
/** A mill's order: that much water through its gate in one round. */
export type Order = { at: number; /** No more than that, either. */ exact?: true };

export type Valley = {
  banks: number[];
  /** A pond that loses a drop at the end of every round. */
  leak?: number;
  /** A gate that never lets more than `most` through. */
  jam?: { gate: number; most: number };
  /** The most the village at the bottom can take in a round. Every drop more costs a sandbag. */
  village?: number;
  /** Two mills that share a shaft: neither fills an order unless both would in the same round. */
  shaft?: [number, number];
};

export type Turn = {
  levels: number[];
  /** What went through each gate. */
  flows: number[];
  /** Drops over each bank, and last of all in the village. */
  spills: number[];
  /** The mills whose order was filled. */
  filled: number[];
};

export const sum = (list: readonly number[]) => list.reduce((a, b) => a + b, 0);
export const meets = (o: Order | undefined, flow: number): boolean => o !== undefined && (o.exact ? flow === o.at : flow >= o.at);

/** One round: all the rain falls, the gates open from the top of the hill down, then whatever stands above a bank is lost over it. `next`
 * is each mill's next order. */
export function run(v: Valley, levels: readonly number[], rain: readonly number[], open: readonly number[], next: readonly (Order | undefined)[]): Turn {
  const n = v.banks.length;
  const out = levels.map((l, i) => l + rain[i]);
  const flows: number[] = [];
  const spills: number[] = [];
  for (let i = 0; i < n; i++) {
    const flow = Math.min(out[i], open[i], v.jam?.gate === i ? v.jam.most : Infinity);
    flows.push(flow);
    out[i] -= flow;
    if (i + 1 < n) out[i + 1] += flow;
  }
  for (let i = 0; i < n; i++) {
    spills.push(Math.max(0, out[i] - v.banks[i]));
    out[i] -= spills[i];
    if (v.leak === i && out[i] > 0) out[i]--;
  }
  spills.push(v.village === undefined ? 0 : Math.max(0, flows[n - 1] - v.village));
  let filled = flows.flatMap((f, i) => (meets(next[i], f) ? [i] : []));
  // Once one of the pair has nothing left to grind, the other works alone.
  if (v.shaft && v.shaft.every((i) => next[i]) && !v.shaft.every((i) => filled.includes(i))) filled = filled.filter((i) => !v.shaft!.includes(i));
  return { levels: out, flows, spills, filled };
}

/** How many cards are laid in a round, whoever is at the table. */
export const LAID = 4;
export const ROUNDS = 9;
/** The most sandbags there is room for. */
export const HEAP = 6;
export const HAND: Record<number, number> = { 1: 5, 2: 5, 3: 4, 4: 4 };

/** How many cards each player lays in a round. With one or three players the wind lays the fourth, off a pile of its own. */
export const SHARE: Record<number, number> = { 1: 3, 2: 2, 3: 1, 4: 1 };
export const windy = (seats: number): boolean => SHARE[seats] * seats < LAID;

/** Who laid a card nobody at the table did. */
export const WIND = 'wind';

/** What the face of a card, such as `C3.17`, says it does: opens gate Cedar by 3. */
export const front = (face: string): Front => ({ gate: LETTERS.indexOf(face[0] as (typeof LETTERS)[number]), open: Number(face[1]) });

/** How many cards `seat` has still to lay this round. */
export const due = (st: { seats: string[]; laid: { seat: string }[]; phase: string }, seat: string): number =>
  st.phase === 'lay' && st.seats.includes(seat) ? SHARE[st.seats.length] - st.laid.filter((c) => c.seat === seat).length : 0;
