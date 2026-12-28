// Deck, hand, zones and counters: plain-JSON values and pure functions that return new ones.
import type { Rng } from '@boardgamecommons/core';

/** Top of the deck is index 0. */
export type Deck = { cards: string[] };

export const deck = {
  create: (ids: readonly string[]): Deck => ({ cards: [...ids] }),
  shuffle: (d: Deck, rng: Rng): Deck => ({ cards: rng.shuffle(d.cards) }),
  /** Takes up to `n` cards from the top; fewer when the deck runs short. */
  draw: (d: Deck, n: number): { deck: Deck; drawn: string[] } => {
    const count = n > 0 ? n : 0;
    return {
      deck: { cards: d.cards.slice(count) },
      drawn: d.cards.slice(0, count),
    };
  },
  size: (d: Deck): number => d.cards.length,
  /** Puts cards on the bottom, for a discard pile that is reshuffled in later. */
  add: (d: Deck, ids: readonly string[]): Deck => ({ cards: [...d.cards, ...ids] }),
};

export type Hand = string[];

export const hand = {
  add: (h: Hand, ...ids: string[]): Hand => [...h, ...ids],
  /** Removes the first copy of `id`; a hand without it comes back unchanged. */
  remove: (h: Hand, id: string): Hand => {
    const i = h.indexOf(id);
    return i < 0 ? [...h] : [...h.slice(0, i), ...h.slice(i + 1)];
  },
  has: (h: Hand, id: string): boolean => h.includes(id),
  /** For `secretAudiences` in a pack with two of some cards, where a card you hold may also be in a hand you can't see. Says which seats may see
   * each card that is hidden from anyone. `stock` is what nobody may see, such as an unopened kitty, and `open` what everyone does. */
  audiences: (hands: { readonly [seat: string]: readonly string[] }, stock: readonly string[] = [], open: readonly string[] = []): Record<string, string[]> => {
    const out: Record<string, string[]> = {};
    for (const c of stock) out[c] = [];
    for (const [seat, cards] of Object.entries(hands)) for (const c of new Set(cards)) (out[c] ??= []).push(seat);
    for (const c of open) delete out[c];
    return out;
  },
};

export type Zones = { [zone: string]: string[] };

export const zones = {
  create: (names: readonly string[]): Zones => Object.fromEntries(names.map((n) => [n, []])),
  /** The zone holding `id`, or undefined. */
  where: (z: Zones, id: string): string | undefined => Object.keys(z).find((n) => z[n].includes(id)),
  /** Moves `id` from whichever zone holds it to the end of `to`. Throws on an unknown zone or an id in no zone. In a pack with two of a card, say
   * which zone it comes `from`: one copy moves. */
  move: (z: Zones, id: string, to: string, from: string | undefined = zones.where(z, id)): Zones => {
    if (!Object.hasOwn(z, to)) throw new Error(`unknown zone ${to}`);
    if (from === undefined || !Object.hasOwn(z, from) || !z[from].includes(id)) throw new Error(`${id} is in no zone`);
    const out: Zones = { ...z, [from]: hand.remove(z[from], id) };
    out[to] = [...out[to], id];
    return out;
  },
};

export type Counters = { [key: string]: number };

export const counters = {
  create: (keys: readonly string[] = [], initial = 0): Counters => Object.fromEntries(keys.map((k) => [k, initial])),
  add: (c: Counters, key: string, n = 1): Counters => ({ ...c, [key]: (c[key] ?? 0) + n }),
  get: (c: Counters, key: string): number => c[key] ?? 0,
};
