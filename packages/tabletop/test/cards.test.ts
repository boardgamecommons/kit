import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRng } from '@boardgamecommons/core';
import { counters, deck, hand, zones } from '../src/index.ts';

const ids = Array.from({ length: 52 }, (_, i) => `c${i}`);

test('a shuffle is a permutation, repeatable from the seed, and leaves the input alone', () => {
  const d = deck.create(ids);
  const a = deck.shuffle(d, createRng('s'));
  assert.deepEqual([...a.cards].sort(), [...ids].sort());
  assert.deepEqual(a, deck.shuffle(d, createRng('s')));
  assert.notDeepEqual(a.cards, ids);
  assert.deepEqual(d.cards, ids);
});

test('draw takes from the top, returns the rest, and stops at an empty deck', () => {
  const d = deck.create(['a', 'b', 'c']);
  const r = deck.draw(d, 2);
  assert.deepEqual(r.drawn, ['a', 'b']);
  assert.equal(deck.size(r.deck), 1);
  assert.equal(deck.size(d), 3);
  const rest = deck.draw(r.deck, 5);
  assert.deepEqual(rest.drawn, ['c']);
  assert.equal(deck.size(rest.deck), 0);
  assert.deepEqual(deck.add(r.deck, ['x']).cards, ['c', 'x']);
});

test('draw clamps negative, zero, and NaN counts to zero without mutating', () => {
  const d = deck.create(['a', 'b', 'c', 'd']);
  for (const n of [-1, -5, 0, Number.NaN]) {
    const r = deck.draw(d, n);
    assert.deepEqual(r.drawn, []);
    assert.deepEqual(r.deck.cards, ['a', 'b', 'c', 'd']);
    assert.notEqual(r.deck.cards, d.cards);
  }
});

test('state survives a JSON round trip', () => {
  const d = deck.shuffle(deck.create(ids), createRng('j'));
  assert.deepEqual(JSON.parse(JSON.stringify(d)), d);
});

test('a hand removes one copy, tolerates a missing card, and never mutates', () => {
  const h = hand.add([], 'QS', '2H', '2H');
  assert.ok(hand.has(h, 'QS'));
  assert.deepEqual(hand.remove(h, '2H'), ['QS', '2H']);
  assert.deepEqual(hand.remove(h, 'KD'), h);
  assert.deepEqual(h, ['QS', '2H', '2H']);
});

test('zones move a card out of its old zone, and refuse bad moves', () => {
  const z = { ...zones.create(['hand', 'trick', 'taken']), hand: ['QS', '2H'] };
  const moved = zones.move(z, 'QS', 'trick');
  assert.deepEqual(moved, { hand: ['2H'], trick: ['QS'], taken: [] });
  assert.equal(zones.where(moved, 'QS'), 'trick');
  assert.equal(zones.where(moved, 'KD'), undefined);
  assert.deepEqual(z.hand, ['QS', '2H']);
  assert.throws(() => zones.move(z, 'QS', 'nowhere'), /unknown zone/);
  assert.throws(() => zones.move(z, 'KD', 'trick'), /no zone/);
  assert.throws(() => zones.move(z, 'QS', 'toString'), /unknown zone/);
  assert.throws(() => zones.move(z, 'QS', 'constructor'), /unknown zone/);
  assert.throws(() => zones.move(z, 'QS', 'trick', 'toString'), /no zone/);
  assert.throws(() => zones.move(z, 'QS', 'trick', 'valueOf'), /no zone/);
});

test('counters default to zero and add without mutating', () => {
  const c = counters.create(['s0', 's1']);
  const c2 = counters.add(counters.add(c, 's0', 5), 's0', -2);
  assert.equal(counters.get(c2, 's0'), 3);
  assert.equal(counters.get(c2, 's2'), 0);
  assert.equal(counters.get(c, 's0'), 0);
  assert.equal(counters.get(counters.add(c, 'new'), 'new'), 1);
});
