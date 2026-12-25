// The order your own cards lie in: grouped into melds, by rank, by suit, or as you laid them yourself. Only this page knows it.
import { byRank, bySuit, group } from '../src/melds.ts';

export type Sort = 'melds' | 'rank' | 'suit' | 'own';
export type Held = {
  sort: Sort;
  /** The card last touched, and the turn it was touched in: one from an earlier turn is no longer chosen. */
  chosen: string;
  at: string;
  /** The hand and the cards as you laid them, for `own`. */
  hand: number;
  own: string[];
};

export const NOTHING: Held = { sort: 'melds', chosen: '', at: '', hand: 0, own: [] };
export const keep = (h: Held): string => [h.sort, h.chosen, h.at, h.hand, h.own.join(',')].join('|');
export function held(local: string | null): Held {
  const [sort, chosen, at, hand, own] = (local ?? keep(NOTHING)).split('|');
  return { sort: sort as Sort, chosen, at, hand: Number(hand), own: own ? own.split(',') : [] };
}

/** The next way to sort, for the button that goes round them. */
export const NEXT: Record<Sort, Sort> = { melds: 'rank', rank: 'suit', suit: 'melds', own: 'melds' };

/** The cards in order, and which stand in a meld: its number, or -1. */
export function arranged(cards: readonly string[], h: Held, hand: number): { card: string; meld: number }[] {
  if (h.sort === 'own' && h.hand === hand) {
    // A card that has come since lies at the right-hand end.
    const own = h.own.filter((c) => cards.includes(c));
    return [...own, ...cards.filter((c) => !own.includes(c))].map((card) => ({ card, meld: -1 }));
  }
  if (h.sort === 'rank' || h.sort === 'suit') return [...cards].sort(h.sort === 'rank' ? byRank : bySuit).map((card) => ({ card, meld: -1 }));
  const { melds, loose } = group(cards);
  return [...melds.flatMap((m, meld) => m.map((card) => ({ card, meld }))), ...loose.map((card) => ({ card, meld: -1 }))];
}
