// The Gin rummy bots. They are handed what their seat may see and nothing else: this file never touches the rules' state.
// easy: often throws and takes without thinking, and misses cards it could lay off. normal: keeps its deadwood low and knocks as soon as it can.
// hard: keeps cards that many others would improve, throws what its rival is least likely to want, and weighs a knock against hands the rival may hold.
import type { BotDifficulty, Rng } from '@boardgamecommons/core';
import type { Move, View } from './index.ts';
import { BONUS } from './score.ts';
import { cardOf, deadwoodWithout, extensions, group, leastDeadwood, mostMelded, numberOf } from './melds.ts';

const cost = (c: number) => Math.min(10, (c % 13) + 1);
const without = (cards: readonly number[], c: number) => cards.filter((x) => x !== c);

/** How hard weighs things, in points of deadwood. Set by playing it against itself: `node scripts/bot-levels.ts gin-rummy` measures the result. */
export const HARD = {
  /** What the average card still to come would save. */
  promise: 2,
  /** What it costs to throw a card the rival can surely use. */
  danger: 6,
  /** How much better a hand must be with the discard in it than without, before it is worth showing that it was wanted. */
  shown: 1,
  /** A knock is worth making once it brings this many points on average. Below that it plays on for a better one, or for gin. */
  knock: 10,
  /** How many cards a turn the rival is thought to have gained from. */
  luck: 0.7,
};
/** How often easy takes or throws without thinking. */
const SLIP = 0.12;
/** Hands imagined for a rival when hard weighs a knock. */
const DEALS = 40;

/** What this seat knows of the cards it can't see. */
type Known = { unseen: number[]; rival: number[]; /** Cards the rival threw or left lying. */ cold: number[]; /** Cards in the rival's hand that nobody saw it take. */ hidden: number; turns: number };

function look(v: View, seat: string): Known {
  const rival = v.seats.find((s) => s !== seat)!;
  const held = v.known[rival].map(numberOf);
  const seen = new Set([...v.hand, ...v.pile].map(numberOf).concat(held));
  const cold = v.turns.filter((t) => t.seat === rival).flatMap((t) => [...(t.offered && !t.took ? [t.offered] : []), ...(t.threw ? [t.threw] : [])]).map(numberOf);
  return {
    unseen: Array.from({ length: 52 }, (_, c) => c).filter((c) => !seen.has(c)),
    rival: held,
    cold,
    hidden: v.handSizes[rival] - held.length,
    turns: v.turns.filter((t) => t.seat === rival && t.threw).length,
  };
}

/** How good ten cards are, lower is better: their deadwood, less what the average unseen card would save. */
function value(hand: readonly number[], k: Known): number {
  const dead = leastDeadwood(hand);
  let saved = 0;
  for (const c of k.unseen) saved += dead + cost(c) - leastDeadwood([...hand, c]);
  return dead - (HARD.promise * saved) / k.unseen.length;
}

/** The pairs of cards that would make a meld with `c`. */
function partners(c: number): [number, number][] {
  const [suit, rank] = [c - (c % 13), c % 13];
  const same = [0, 13, 26, 39].map((s) => s + rank).filter((x) => x !== c);
  const out: [number, number][] = [[same[0], same[1]], [same[0], same[2]], [same[1], same[2]]];
  for (const [a, b] of [[-2, -1], [-1, 1], [1, 2]]) if (rank + a >= 0 && rank + b < 13) out.push([suit + rank + a, suit + rank + b]);
  return out;
}

/** How likely the rival is to want a card, from 0 to about 1: whether it may hold two others that go with it. */
function danger(c: number, k: Known): number {
  const chance = k.hidden / Math.max(1, k.unseen.length);
  const holds = (x: number) => {
    if (k.rival.includes(x)) return 1;
    if (!k.unseen.includes(x)) return 0;
    // Somebody who throws a card, or leaves it lying, seldom holds its neighbours.
    const near = k.cold.some((y) => y % 13 === x % 13 || (Math.floor(y / 13) === Math.floor(x / 13) && Math.abs(y - x) === 1));
    return near ? chance * 0.5 : chance;
  };
  let none = 1;
  for (const [a, b] of partners(c)) none *= 1 - holds(a) * holds(b);
  return 1 - none;
}

type Layoff = { deadwood: number; first: { card: string; meld: number } | null };

/** The least deadwood a player can be left with once they have laid off on `melds`, and the first card to lay to get there. The order cards are laid
 * in makes no difference, so each meld is done with before the next, and the low end of a run before its high end. */
export function bestLayoff(melds: readonly (readonly string[])[], hand: readonly string[]): Layoff {
  let best: Layoff = { deadwood: leastDeadwood(hand.map(numberOf)), first: null };
  const lay = (from: number, up: boolean, table: readonly (readonly string[])[], held: readonly string[], first: Layoff['first']) => {
    for (let meld = from; meld < table.length; meld++) {
      const low = Math.min(...table[meld].map(numberOf));
      for (const card of extensions(table[meld])) {
        const higher = numberOf(card) > low;
        if (!held.includes(card) || (meld === from && up && !higher)) continue;
        const left = held.filter((c) => c !== card);
        const start = first ?? { card, meld };
        const deadwood = leastDeadwood(left.map(numberOf));
        if (deadwood < best.deadwood) best = { deadwood, first: start };
        lay(meld, higher, table.map((x, i) => (i === meld ? [...x, card] : x)), left, start);
      }
    }
  };
  lay(0, false, melds, hand, null);
  return best;
}

/** A hand the rival may hold: what it is known to hold, and the best of some cards it may have seen since the deal. */
function imagined(k: Known, rng: Rng): number[] {
  const seen = Math.min(6, Math.round(k.turns * HARD.luck));
  const pool = [...k.rival, ...rng.shuffle(k.unseen).slice(0, k.hidden + seen)];
  const { used } = mostMelded(pool);
  const melded = pool.filter((_, i) => used & (1 << i));
  const loose = pool.filter((_, i) => !(used & (1 << i))).sort((a, b) => cost(a) - cost(b));
  return [...melded, ...loose].slice(0, k.rival.length + k.hidden);
}

/** What knocking with `hand` left would bring on average. */
function knockWorth(melds: string[][], deadwood: number, k: Known, rng: Rng): number {
  let sum = 0;
  for (let n = 0; n < DEALS; n++) {
    const theirs = bestLayoff(melds, imagined(k, rng).map(cardOf)).deadwood;
    sum += theirs > deadwood ? theirs - deadwood : theirs - deadwood - BONUS;
  }
  return sum / DEALS;
}

/** A move for `seat` from what it can see. `legal` is what it may do now. */
export function chooseMove(v: View, seat: string, legal: readonly Move[], rng: Rng, difficulty: BotDifficulty): Move {
  if (legal.length === 1) return legal[0];
  const slip = (chance: number) => difficulty === 'easy' && rng.next() < chance;
  const hand = v.hand.map(numberOf);

  if (v.phase === 'layoff') {
    const { first } = bestLayoff(v.knock!.melds, v.hand);
    return first && !slip(0.5) ? { kind: 'lay', ...first } : { kind: 'done' };
  }

  if (v.phase === 'offer' || v.phase === 'draw') {
    const leave: Move = v.phase === 'offer' ? { kind: 'pass' } : { kind: 'draw' };
    if (slip(SLIP)) return legal[rng.int(legal.length)];
    const card = numberOf(v.pile.at(-1)!);
    const after = [...hand, card];
    if (difficulty === 'hard') {
      const k = look(v, seat);
      const best = Math.min(...hand.map((c) => value(without(after, c), k)));
      return best < value(hand, k) - HARD.shown ? { kind: 'take' } : leave;
    }
    // Only for a meld, because a low card on its own is not worth a turn, and only if it leaves less than before: two players who went on taking
    // each other's discards for nothing would never finish.
    const best = Math.min(...deadwoodWithout(after).slice(0, -1));
    return leastDeadwood(after) < leastDeadwood(hand) + cost(card) && best < leastDeadwood(hand) ? { kind: 'take' } : leave;
  }

  const cards = legal.flatMap((m) => (m.kind === 'discard' ? [numberOf(m.card)] : []));
  const knocks = legal.flatMap((m) => (m.kind === 'knock' ? [numberOf(m.card)] : []));
  const left = deadwoodWithout(hand);
  const dead = new Map(hand.map((c, i) => [c, left[i]]));
  const least = (from: number[], score: (c: number) => number) => from.reduce((a, b) => (score(b) < score(a) ? b : a));
  const lightest = (c: number) => dead.get(c)! - cost(c) / 100;

  if (knocks.length && !slip(0.5)) {
    const card = least(knocks, lightest);
    if (difficulty !== 'hard' || dead.get(card) === 0) return { kind: 'knock', card: cardOf(card) };
    const k = look(v, seat);
    const { melds, deadwood } = group(without(hand, card).map(cardOf), [...v.pile, cardOf(card)]);
    if (knockWorth(melds, deadwood, k, rng) >= HARD.knock) return { kind: 'knock', card: cardOf(card) };
  }
  if (slip(SLIP)) return { kind: 'discard', card: cardOf(cards[rng.int(cards.length)]) };
  if (difficulty !== 'hard') return { kind: 'discard', card: cardOf(least(cards, lightest)) };
  const k = look(v, seat);
  const scores = new Map(cards.map((c) => [c, value(without(hand, c), k) + HARD.danger * danger(c, k) - cost(c) / 100]));
  return { kind: 'discard', card: cardOf(least(cards, (c) => scores.get(c)!)) };
}
