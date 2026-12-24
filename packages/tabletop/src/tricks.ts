// Trick-taking: whose turn it is, what may be played, who wins, and what a bot may suppose of the hands it can't see. Every function works on
// plain card ids, so it suits any deck: `TrickCards` says how to read one.
import type { Rng, SeatId } from '@boardgamecommons/core';
import { playingCards } from './playing-cards.ts';

/** One card played to a trick. */
export type Play = { seat: SeatId; card: string };

export interface TrickCards {
  suit(card: string): string;
  /** Higher beats lower within a suit. */
  rank(card: string): number;
  /** The suit that beats the others. Leave it out for a game without trumps. */
  trump?: string;
  /** The suit its leader named for a card that has none of its own, such as the joker without trumps. The others must follow it. */
  named?: string;
}

export interface TrumpOptions {
  /** The trump suit. Leave it out when only the cards in `top` are trumps. */
  suit?: string | null;
  /** Cards that are trumps whatever their suit and beat every other trump, highest first: the joker and the bowers, or the queens and jacks. */
  top?: readonly string[];
  /** The ranks from low to high, where a ten beats a king. Default: two to ace. */
  ranks?: readonly string[];
}

/** How to read the cards once trumps are known. A card in `top` belongs to trumps alone: it follows trumps, and never the suit printed on it. */
export function trumps({ suit: named = null, top = [], ranks = playingCards.ranks }: TrumpOptions): TrickCards & { suit(card: string): string; trump: string; compare(a: string, b: string): number } {
  const trump = named ?? TOP_ONLY;
  const suit = (card: string) => (top.includes(card) ? trump : playingCards.suit(card));
  const rank = (card: string) => (top.includes(card) ? 100 + top.length - top.indexOf(card) : ranks.indexOf(card.slice(0, -1)));
  const group = (card: string) => (suit(card) === trump ? 9 : (playingCards.suits as readonly string[]).indexOf(suit(card)));
  // Sorts a hand by suit, then from low to high, with trumps last.
  return { suit, rank, trump, compare: (a, b) => group(a) - group(b) || rank(a) - rank(b) };
}

/** The name of the trump suit when no printed suit is trumps. */
const TOP_ONLY = 'T';

/** How often `dealUnseen` starts over before it gives up on what the seats are known to be out of. */
const ATTEMPTS = 12;

const winner = (cards: readonly string[], { suit, rank, trump }: TrickCards): number => {
  const power = (c: string) => (suit(c) === trump ? 1000 : suit(c) === suit(cards[0]) ? 0 : -1000) + rank(c);
  return cards.reduce((best, c, i) => (power(c) > power(cards[best]) ? i : best), 0);
};

export const tricks = {
  /** Who plays next when `leader` led and `played` cards are down. */
  turn: (seats: readonly SeatId[], leader: SeatId, played: number): SeatId => seats[(seats.indexOf(leader) + played) % seats.length],
  /** Who played each card of a trick that `leader` led. */
  plays: (seats: readonly SeatId[], leader: SeatId, cards: readonly string[]): Play[] => cards.map((card, i) => ({ seat: tricks.turn(seats, leader, i), card })),
  /** The suit this hand must follow, or null when it may play anything: nothing is led yet, or it holds none of that suit. */
  mustFollow: (hand: readonly string[], trick: readonly string[], { suit, named }: Pick<TrickCards, 'suit' | 'named'>): string | null => {
    if (!trick.length) return null;
    const led = named ?? suit(trick[0]);
    return hand.some((c) => suit(c) === led) ? led : null;
  },
  /** Which card of a trick wins it: the highest trump, or the highest card of the suit led. Of two the same, the first played. */
  winner,
  /** The finished tricks of a hand, each in the order it was played, from the pile of tricks each seat has won. */
  finished: (seats: readonly SeatId[], won: (seat: SeatId) => readonly string[], cards: TrickCards): Play[][] =>
    seats.flatMap((taker, t) => {
      const pile = won(taker);
      const n = seats.length;
      return Array.from({ length: pile.length / n }, (_, k) => {
        const trick = pile.slice(k * n, k * n + n);
        const best = winner(trick, cards);
        return trick.map((card, i) => ({ seat: seats[(t - best + i + n) % n], card }));
      });
    }),
  /** For a bot that imagines the hands it can't see. Deals `cards` out at random, `room[i]` of them to seat i, and never gives a seat a card it
   * `may` not hold, such as a suit it has failed to follow. When no such deal turns up it ignores `may`, so there is always one to think about. */
  dealUnseen: <C>(cards: readonly C[], room: readonly number[], may: (seat: number, card: C) => boolean, rng: Rng): C[][] => {
    const freedom = (c: C) => room.reduce((n, r, s) => n + (r > 0 && may(s, c) ? 1 : 0), 0);
    // The cards with the fewest homes go first.
    const order = rng.shuffle(cards).map((c) => ({ c, f: freedom(c) })).sort((a, b) => a.f - b.f);
    for (let attempt = 1; ; attempt++) {
      const hands: C[][] = room.map(() => []);
      const left = [...room];
      const last = attempt >= ATTEMPTS;
      const stuck = order.some(({ c }) => {
        const fits = (s: number) => left[s] > 0 && (last || may(s, c));
        const total = left.reduce((n, r, s) => n + (fits(s) ? r : 0), 0);
        if (!total) return true;
        let at = rng.int(total);
        for (let s = 0; s < left.length; s++) {
          if (!fits(s)) continue;
          at -= left[s];
          if (at >= 0) continue;
          hands[s].push(c);
          left[s]--;
          return false;
        }
        return true;
      });
      if (!stuck || last) return hands;
    }
  },
};
