// Sets, runs and deadwood. The rules, the bots and the table all group a hand with this file, so it imports nothing: the table's page must not pull
// tabletop in. A card in numbers is `suit * 13 + rank`, with the ace as rank 0: an ace is low, and no run goes round the corner.
const SUITS = 'CDSH';
const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];

export const numberOf = (card: string): number => SUITS.indexOf(card.slice(-1)) * 13 + RANKS.indexOf(card.slice(0, -1));
export const cardOf = (n: number): string => RANKS[n % 13] + SUITS[Math.floor(n / 13)];
/** What a card costs when it is in no meld: an ace 1, a court card 10. */
export const worthOf = (card: string): number => Math.min(10, (numberOf(card) % 13) + 1);
export const worthOfAll = (cards: readonly string[]): number => cards.reduce((sum, c) => sum + worthOf(c), 0);
/** From the ace up, and by suit within a rank. */
export const byRank = (a: string, b: string): number => (numberOf(a) % 13) - (numberOf(b) % 13) || numberOf(a) - numberOf(b);
/** Suit by suit, from the ace up. */
export const bySuit = (a: string, b: string): number => numberOf(a) - numberOf(b);

export type Grouping = {
  /** Three or four of a rank, or three or more of a suit in a row. Each is in order. */
  melds: string[][];
  /** The cards in no meld, from the lowest. */
  loose: string[];
  deadwood: number;
};

/** The melds in a hand, as masks of places in `cards`: sets of three and four, and runs of every length from three. */
function meldsIn(cards: readonly number[]): number[] {
  const at = new Array<number>(52).fill(-1);
  cards.forEach((c, i) => (at[c] = i));
  const out: number[] = [];
  for (let r = 0; r < 13; r++) {
    const same: number[] = [];
    for (let c = r; c < 52; c += 13) if (at[c] >= 0) same.push(1 << at[c]);
    if (same.length < 3) continue;
    const all = same.reduce((a, b) => a | b);
    out.push(all);
    if (same.length === 4) for (const one of same) out.push(all & ~one);
  }
  for (let s = 0; s < 52; s += 13)
    for (let from = 0; from < 11; from++) {
      let mask = 0;
      for (let r = from; r < 13 && at[s + r] >= 0; r++) {
        mask |= 1 << at[s + r];
        if (r - from >= 2) out.push(mask);
      }
    }
  return out;
}

const cost = (c: number) => Math.min(10, (c % 13) + 1);

const savedBy = (meld: number, cards: readonly number[]): number => cards.reduce((n, c, i) => (meld & (1 << i) ? n + cost(c) : n), 0);

/** The most points that melds can save, and which places in `cards` they use. The bots ask this thousands of times, so it works in numbers. */
export function mostMelded(cards: readonly number[]): { saved: number; used: number } {
  const melds = meldsIn(cards);
  const best = { saved: 0, used: 0 };
  if (!melds.length) return best;
  const saves = melds.map((m) => savedBy(m, cards));
  const pick = (from: number, used: number, saved: number) => {
    if (saved > best.saved) [best.saved, best.used] = [saved, used];
    for (let i = from; i < melds.length; i++) if (!(melds[i] & used)) pick(i + 1, used | melds[i], saved + saves[i]);
  };
  pick(0, 0, 0);
  return best;
}

/** The least deadwood a hand can be left with. */
export function leastDeadwood(cards: readonly number[]): number {
  let total = 0;
  for (const c of cards) total += cost(c);
  return total - mostMelded(cards).saved;
}

/** The least deadwood left by each discard, in the order of `cards`. It looks at every way to meld once, where asking about each discard on its own would look
 * eleven times: a move has 25 ms on a host. */
export function deadwoodWithout(cards: readonly number[]): number[] {
  const melds = meldsIn(cards);
  const saves = melds.map((m) => savedBy(m, cards));
  const best = cards.map(() => 0);
  const pick = (from: number, used: number, saved: number) => {
    for (let i = 0; i < cards.length; i++) if (saved > best[i] && !(used & (1 << i))) best[i] = saved;
    for (let i = from; i < melds.length; i++) if (!(melds[i] & used)) pick(i + 1, used | melds[i], saved + saves[i]);
  };
  pick(0, 0, 0);
  const total = cards.reduce((n, c) => n + cost(c), 0);
  return cards.map((c, i) => total - cost(c) - best[i]);
}

/** The cards that would make a meld longer. */
export function extensions(meld: readonly string[]): string[] {
  const cards = meld.map(numberOf).sort((a, b) => a - b);
  if (cards[0] % 13 === cards[1] % 13) return [0, 1, 2, 3].map((s) => s * 13 + (cards[0] % 13)).filter((c) => !cards.includes(c)).map(cardOf);
  const [low, high] = [cards[0], cards.at(-1)!];
  return [...(low % 13 ? [low - 1] : []), ...(high % 13 < 12 ? [high + 1] : [])].map(cardOf);
}

/** The best way to group a hand: the least deadwood. Where two ways leave the same, it is the one that gives a rival the fewest cards to lay off,
 * leaving out `gone`, which are known to be out of their reach. */
export function group(hand: readonly string[], gone: readonly string[] = []): Grouping {
  const cards = [...hand].sort(bySuit);
  const melds = meldsIn(cards.map(numberOf));
  const dead = new Set([...cards, ...gone]);
  const cardsOf = (mask: number) => cards.filter((_, i) => mask & (1 << i));
  const open = melds.map((m) => extensions(cardsOf(m)).filter((c) => !dead.has(c)));
  const saves = melds.map((m) => worthOfAll(cardsOf(m)));
  let best: { picked: number[]; score: number[] } = { picked: [], score: [0, 0, 0, 0] };
  const pick = (from: number, used: number, picked: number[], saved: number) => {
    if (picked.length) {
      // More saved, then fewer cards to lay off, then more cards melded, then fewer and longer melds.
      const score = [saved, -new Set(picked.flatMap((i) => open[i])).size, picked.reduce((n, i) => n + cardsOf(melds[i]).length, 0), -picked.length];
      const at = score.findIndex((n, i) => n !== best.score[i]);
      if (at >= 0 && score[at] > best.score[at]) best = { picked, score };
    }
    for (let i = from; i < melds.length; i++) if (!(melds[i] & used)) pick(i + 1, used | melds[i], [...picked, i], saved + saves[i]);
  };
  pick(0, 0, [], 0);
  const used = best.picked.reduce((mask, i) => mask | melds[i], 0);
  const loose = cards.filter((_, i) => !(used & (1 << i))).sort(byRank);
  return { melds: best.picked.map((i) => cardsOf(melds[i])), loose, deadwood: worthOfAll(loose) };
}
