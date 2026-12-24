// Counting cribbage hands and cards in play. `countSteps` finds each score one at a time, for the table to show. `quickCount` adds them up another
// way, for the bots. `node scripts/cribbage-hands.ts` holds the two against each other on every possible hand.
import { playingCards } from '@boardgamecommons/tabletop';

export type StepKind = 'fifteen' | 'thirty-one' | 'pair' | 'run' | 'flush' | 'nobs' | 'last';
/** One score and the cards that make it. */
export type Step = { kind: StepKind; cards: string[]; points: number };

/** 1 for an ace, up to 13 for a king: aces are low in cribbage. */
export const order = (card: string): number => ((playingCards.rank(card) + 1) % 13) + 1;
/** What a card adds to the count. */
export const value = (card: string): number => Math.min(10, order(card));
const suit = playingCards.suit;
const sum = (cards: readonly string[]) => cards.reduce((n, c) => n + value(c), 0);
const byOrder = (a: string, b: string) => order(a) - order(b) || playingCards.compare(a, b);
const total = (steps: readonly Step[]) => steps.reduce((n, s) => n + s.points, 0);
export { total as pointsOf };

const isRun = (cards: readonly string[]) => {
  const at = cards.map(order).sort((a, b) => a - b);
  return cards.length > 2 && at.every((n, i) => i === 0 || n === at[i - 1] + 1);
};

/** Every score in a hand or crib of four with the starter, in the order players call them out: fifteens, pairs, runs, flush, his nobs. */
export function countSteps(four: readonly string[], starter: string, crib: boolean): Step[] {
  const five = [...four, starter].sort(byOrder);
  const sets = Array.from({ length: 31 }, (_, i) => five.filter((_, k) => ((i + 1) >> k) & 1)).sort((a, b) => a.length - b.length);
  const steps: Step[] = sets.filter((s) => sum(s) === 15).map((cards) => ({ kind: 'fifteen', cards, points: 2 }));
  // Two alike are 2, three are 6 and four are 12: one score for each pair among them.
  for (const n of new Set(five.map(order))) {
    const cards = five.filter((c) => order(c) === n);
    if (cards.length > 1) steps.push({ kind: 'pair', cards, points: cards.length * (cards.length - 1) });
  }
  const runs = sets.filter(isRun);
  const longest = Math.max(0, ...runs.map((r) => r.length));
  for (const cards of runs) if (cards.length === longest) steps.push({ kind: 'run', cards, points: longest });
  // A crib's flush needs the starter too.
  if (four.every((c) => suit(c) === suit(four[0]))) {
    if (suit(starter) === suit(four[0])) steps.push({ kind: 'flush', cards: five, points: 5 });
    else if (!crib) steps.push({ kind: 'flush', cards: [...four].sort(byOrder), points: 4 });
  }
  const nobs = `J${suit(starter)}`;
  if (four.includes(nobs)) steps.push({ kind: 'nobs', cards: [nobs], points: 1 });
  return steps;
}

/** The same total from the numbers alone: how many ways the values make fifteen, and how many of each rank there are. `n` is `playingCards.number`. */
export function quickCount(four: readonly number[], starter: number, crib: boolean): number {
  const ways = new Uint8Array(16);
  const ranks = new Uint8Array(15);
  ways[0] = 1;
  for (let i = 0; i < 5; i++) {
    const at = (((i < 4 ? four[i] : starter) % 13) + 1) % 13;
    ranks[at]++;
    const v = at > 8 ? 10 : at + 1;
    for (let s = 15; s >= v; s--) ways[s] += ways[s - v];
  }
  let points = ways[15] * 2;
  let [length, copies] = [0, 1];
  for (let r = 0; r < 14; r++) {
    const n = ranks[r];
    if (n) {
      points += n * (n - 1);
      length++;
      copies *= n;
    } else {
      if (length > 2) points += length * copies;
      [length, copies] = [0, 1];
    }
  }
  const s = Math.floor(four[0] / 13);
  if (Math.floor(four[1] / 13) === s && Math.floor(four[2] / 13) === s && Math.floor(four[3] / 13) === s) {
    if (Math.floor(starter / 13) === s) points += 5;
    else if (!crib) points += 4;
  }
  // Nine is the jack.
  const nobs = Math.floor(starter / 13) * 13 + 9;
  if (four[0] === nobs || four[1] === nobs || four[2] === nobs || four[3] === nobs) points++;
  return points;
}

/** What the last of these cards scores in play. They are the cards since the count last started again. */
export function playSteps(cards: readonly string[]): Step[] {
  const steps: Step[] = [];
  const count = sum(cards);
  if (count === 15) steps.push({ kind: 'fifteen', cards: [...cards], points: 2 });
  if (count === 31) steps.push({ kind: 'thirty-one', cards: [...cards], points: 2 });
  let alike = 1;
  while (alike < cards.length && order(cards[cards.length - 1 - alike]) === order(cards[cards.length - 1])) alike++;
  if (alike > 1) steps.push({ kind: 'pair', cards: cards.slice(-alike), points: alike * (alike - 1) });
  for (let n = cards.length; n > 2; n--)
    if (isRun(cards.slice(-n))) {
      steps.push({ kind: 'run', cards: cards.slice(-n), points: n });
      break;
    }
  return steps;
}
