// The standard deck of 52, for any game played with one. A card is its rank and suit, such as `10H` or `QS`.

const suits = ['C', 'D', 'S', 'H'] as const;
const ranks = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'] as const;
const RANK_NAME = ['two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'jack', 'queen', 'king', 'ace'];
const SUIT_NAME: Record<string, string> = { C: 'clubs', D: 'diamonds', S: 'spades', H: 'hearts' };

const suit = (card: string): string => card.slice(-1);
const rank = (card: string): number => (ranks as readonly string[]).indexOf(card.slice(0, -1));

export const playingCards = {
  suits,
  ranks,
  /** All 52, suit by suit from the two to the ace: give them to `deck.create`. */
  ids: suits.flatMap((s) => ranks.map((r) => r + s)) as readonly string[],
  suit,
  /** 0 for a two, up to 12 for an ace. */
  rank,
  /** `the queen of spades`, for a sentence. */
  name: (card: string): string => `the ${RANK_NAME[rank(card)]} of ${SUIT_NAME[suit(card)]}`,
  /** Sorts a hand by suit, then from low to high. */
  compare: (a: string, b: string): number => (suits as readonly string[]).indexOf(suit(a)) - (suits as readonly string[]).indexOf(suit(b)) || rank(a) - rank(b),
  /** The card's place in `ids`, for a bot that works in numbers: `Math.floor(n / 13)` is its suit and `n % 13` its rank. */
  number: (card: string): number => (suits as readonly string[]).indexOf(suit(card)) * 13 + rank(card),
  /** The card at that place. */
  at: (n: number): string => ranks[n % 13] + suits[Math.floor(n / 13)],
  /** Cards by number as four masks, one for each suit, with a bit for each rank held. */
  masks: (numbers: readonly number[]): number[] => {
    const out = [0, 0, 0, 0];
    for (const n of numbers) out[Math.floor(n / 13)] |= 1 << (n % 13);
    return out;
  },
};
