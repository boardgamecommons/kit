import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRng } from '@boardgamecommons/core';
import { bestLayoff } from '../src/bot.ts';
import { cardOf, deadwoodWithout, extensions, group, leastDeadwood, numberOf, worthOf, worthOfAll } from '../src/melds.ts';

const cards = (s: string) => s.split(' ').filter(Boolean);
const shape = (s: string, gone = '') => {
  const g = group(cards(s), cards(gone));
  return `${g.melds.map((m) => m.join(' ')).sort().join(' | ')} / ${g.loose.join(' ')} = ${g.deadwood}`;
};

test('sets, runs and what is left over', () => {
  assert.equal(shape('7C 7D 7H 4S 5S 6S KD'), '4S 5S 6S | 7C 7D 7H / KD = 10');
  assert.equal(shape('AS 2S 3S QH KH AH'), 'AS 2S 3S / AH QH KH = 21', 'an ace is low, and no run goes round the corner');
  assert.equal(shape('10C JC QC KC 9D'), '10C JC QC KC / 9D = 9');
  assert.equal(shape('4H 5H 6H 6C 6D'), '6C 6D 6H / 4H 5H = 9', 'a card in two melds goes where it saves the most');
  assert.equal(shape('3C 4C 5C 6C 7C 8C'), '3C 4C 5C 6C 7C 8C /  = 0', 'one long run, not two short ones');
  assert.deepEqual(['AC', '10H', 'JD', 'KS', '7D'].map(worthOf), [1, 10, 10, 10, 7]);
});

test('of two ways that leave the same, the one a rival can add least to', () => {
  // The fives and sixes make three sets or three runs with the sevens. Nothing fits a set of three once its fourth card has gone.
  assert.equal(shape('5C 5D 5H 6C 6D 6H 7C 7D 7H', '5S 6S 7S'), '5C 5D 5H | 6C 6D 6H | 7C 7D 7H /  = 0');
  assert.equal(shape('5C 5D 5H 6C 6D 6H 7C 7D 7H', '4C 4D 4H 8C 8D 8H'), '5C 6C 7C | 5D 6D 7D | 5H 6H 7H /  = 0');
});

test('what would make a meld longer', () => {
  assert.deepEqual(extensions(cards('8C 8D 8H')), ['8S']);
  assert.deepEqual(extensions(cards('8C 8D 8S 8H')), []);
  assert.deepEqual(extensions(cards('AC 2C 3C')), ['4C']);
  assert.deepEqual(extensions(cards('JH QH KH')), ['10H']);
  assert.deepEqual(extensions(cards('5D 6D 7D')), ['4D', '8D']);
});

/** The least deadwood found the long way: every subset of the hand is held against the definition of a meld, and every way to share the cards out is tried. */
function slowDeadwood(hand: string[]): number {
  const n = hand.length;
  const suit = hand.map((c) => c.slice(-1));
  const rank = hand.map((c) => ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'].indexOf(c.slice(0, -1)));
  // What each subset has in it, from the subset without its first card.
  const about = [{ count: 0, low: 99, high: -1, suit: '' }];
  const isMeld = (mask: number): boolean => {
    const i = 31 - Math.clz32(mask & -mask);
    const rest = about[mask & (mask - 1)];
    const it = { count: rest.count + 1, low: Math.min(rest.low, rank[i]), high: Math.max(rest.high, rank[i]), suit: rest.count && rest.suit !== suit[i] ? 'mixed' : suit[i] };
    about[mask] = it;
    return it.count >= 3 && (it.low === it.high || (it.suit !== 'mixed' && it.high - it.low === it.count - 1));
  };
  // By its first card, so that every way is tried once.
  const by: number[][] = hand.map(() => []);
  for (let mask = 1; mask < 1 << n; mask++) if (isMeld(mask)) by[31 - Math.clz32(mask & -mask)].push(mask);
  const costs = rank.map((r) => (r >= 9 ? 10 : r + 1));
  const least = (i: number, used: number): number => {
    if (i === n) return 0;
    if (used & (1 << i)) return least(i + 1, used);
    let best = costs[i] + least(i + 1, used);
    for (const mask of by[i]) if (!(mask & used)) best = Math.min(best, least(i + 1, used | mask));
    return best;
  };
  return least(0, 0);
}

test('the best grouping agrees with a slow search on 100,000 hands', () => {
  const rng = createRng('gin-groupings');
  const all = Array.from({ length: 52 }, (_, c) => c);
  // Half are any ten or eleven cards. The rest come from a few neighbouring ranks, where melds fight over the same cards.
  let [melded, fought] = [0, 0];
  for (let i = 0; i < 100_000; i++) {
    const low = rng.int(8);
    const from = i % 2 ? all : all.filter((c) => c % 13 >= low && c % 13 < low + 6);
    const picked: number[] = [];
    while (picked.length < 10 + (i % 4 > 1 ? 1 : 0)) {
      const c = from[rng.int(from.length)];
      if (!picked.includes(c)) picked.push(c);
    }
    const hand = picked.map(cardOf);
    const slow = slowDeadwood(hand);
    const g = group(hand);
    assert.equal(g.deadwood, slow, hand.join(' '));
    assert.equal(leastDeadwood(picked), slow, hand.join(' '));
    if (i % 20 === 0) assert.deepEqual(deadwoodWithout(picked), hand.map((c) => slowDeadwood(hand.filter((x) => x !== c))), hand.join(' '));
    assert.deepEqual([...g.melds.flat(), ...g.loose].sort(), [...hand].sort(), 'every card is in one place');
    assert.equal(worthOfAll(g.loose), slow);
    if (g.melds.length) melded++;
    if (g.melds.length > 1) fought++;
  }
  assert.ok(melded > 50_000 && fought > 20_000, `${melded} hands had a meld, ${fought} more than one`);
});

test('the best way to lay off agrees with trying every order', () => {
  const every = (melds: string[][], hand: string[]): number =>
    Math.min(leastDeadwood(hand.map(numberOf)), ...melds.flatMap((m, i) => extensions(m).filter((c) => hand.includes(c)).map((c) => every(melds.map((x, j) => (j === i ? [...x, c] : x)), hand.filter((x) => x !== c)))));
  const rng = createRng('gin-layoffs');
  let useful = 0;
  for (let i = 0; i < 20_000; i++) {
    const deal = rng.shuffle(Array.from({ length: 24 }, (_, c) => (c % 8) + 13 * Math.floor(c / 8))).map(cardOf);
    const { melds } = group(deal.slice(0, 10));
    const hand = deal.slice(10, 18);
    if (!melds.length) continue;
    const { deadwood, first } = bestLayoff(melds, hand);
    assert.equal(deadwood, every(melds, hand), `${melds.join(' | ')} and ${hand.join(' ')}`);
    if (!first) continue;
    useful++;
    // The first card leads there too.
    assert.equal(bestLayoff(melds.map((m, j) => (j === first.meld ? [...m, first.card] : m)), hand.filter((c) => c !== first.card)).deadwood, deadwood);
  }
  assert.ok(useful > 2000, `${useful}`);
});
