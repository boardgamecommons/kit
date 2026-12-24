// Playing cards: the standard deck of 52, and the shorter, doubled and jokered packs made from it. A card is its rank and suit, such as `10H`
// or `QS`; the joker is `X`, in a suit of its own. In a doubled pack both copies have the same name, on purpose: nobody can learn which was which
// from a name that doesn't say.

const suits = ['C', 'D', 'S', 'H'] as const;
const ranks = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'] as const;
const RANK_NAME = ['two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'jack', 'queen', 'king', 'ace'];
const SUIT_NAME: Record<string, string> = { C: 'clubs', D: 'diamonds', S: 'spades', H: 'hearts' };

/** The other suit of the same colour. */
const PARTNER: Record<string, string> = { C: 'S', S: 'C', D: 'H', H: 'D' };
const JOKER = 'X';

export interface PackOptions {
  /** The lowest rank, for every suit or suit by suit: `{ C: '5', S: '5', D: '4', H: '4' }`. Default: the two. */
  from?: string | Readonly<Record<string, string>>;
  /** 2 for a doubled pack. Default 1. */
  copies?: number;
  /** Default 0. */
  jokers?: number;
}

const suit = (card: string): string => card.slice(-1);
const rank = (card: string): number => (ranks as readonly string[]).indexOf(card.slice(0, -1));

export const playingCards = {
  suits,
  ranks,
  /** All 52, suit by suit from the two to the ace: give them to `deck.create`. */
  ids: suits.flatMap((s) => ranks.map((r) => r + s)) as readonly string[],
  /** A pack of another size, for `deck.create`: `{ from: '9' }` has 24 cards, `{ from: '7' }` 32, `{ from: '9', copies: 2 }` 48. */
  pack: ({ from = '2', copies = 1, jokers = 0 }: PackOptions = {}): string[] => {
    const one = suits.flatMap((s) => {
      const low = (ranks as readonly string[]).indexOf(typeof from === 'string' ? from : (from[s] ?? '2'));
      if (low < 0) throw new Error(`no such rank to start ${SUIT_NAME[s]} from`);
      return ranks.slice(low).map((r) => r + s);
    });
    return [...Array.from({ length: copies }, () => one).flat(), ...Array.from({ length: jokers }, () => JOKER)];
  },
  joker: JOKER,
  /** The jack of this suit and the jack of the same colour: the right and left bower, for `trumps`. */
  bowers: (s: string): string[] => [`J${s}`, `J${PARTNER[s]}`],
  suit,
  /** 0 for a two, up to 12 for an ace. The joker has -1. */
  rank,
  /** `the queen of spades`, for a sentence. */
  name: (card: string): string => card === JOKER ? 'the joker' : `the ${RANK_NAME[rank(card)]} of ${SUIT_NAME[suit(card)]}`,
  /** Sorts a hand by suit, then from low to high. */
  compare: (a: string, b: string): number => (suits as readonly string[]).indexOf(suit(a)) - (suits as readonly string[]).indexOf(suit(b)) || rank(a) - rank(b),
  /** The card's place in `ids` (the joker has none), for a bot that works in numbers: `Math.floor(n / 13)` is its suit and `n % 13` its rank. */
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
