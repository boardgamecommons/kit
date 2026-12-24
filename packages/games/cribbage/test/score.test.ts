import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRng } from '@boardgamecommons/core';
import { playingCards } from '@boardgamecommons/tabletop';
import { countSteps, playSteps, pointsOf, quickCount } from '../src/score.ts';

const cards = (s: string) => s.split(' ');
/** What a hand is worth, as `kind points` in the order it is called out. */
const called = (four: string, starter: string, crib = false) => countSteps(cards(four), starter, crib).map((s) => `${s.kind} ${s.points}`);
const worth = (four: string, starter: string, crib = false) => pointsOf(countSteps(cards(four), starter, crib));

test('a hand is counted in the order players call it: fifteens, pairs, runs, flush, his nobs', () => {
  assert.equal(worth('5C 5D 5H JS', '5S'), 29);
  assert.deepEqual(called('5C 5D 5H JS', '5S'), [...Array(8).fill('fifteen 2'), 'pair 12', 'nobs 1']);
  assert.equal(worth('5C 5D 5H 5S', 'JS'), 28, 'the jack is the starter, so no nobs');
  assert.deepEqual(called('7C 8D 8H 9S', 'AS'), ['fifteen 2', 'fifteen 2', 'pair 2', 'run 3', 'run 3']);
  assert.deepEqual(called('3C 4D 5H 6S', '7S'), ['fifteen 2', 'fifteen 2', 'run 5'], 'only the longest run counts');
  assert.deepEqual(called('QC KD AH 3S', '6S'), [], 'an ace is low, so there is no run round the corner');
  assert.equal(worth('2C 4D 6H 8S', '10C'), 0);
});

test('a hand’s flush needs four cards, a crib’s needs the starter too', () => {
  assert.deepEqual(called('2C 4C 6C 8C', 'KD'), ['flush 4']);
  assert.deepEqual(called('2C 4C 6C 8C', 'KD', true), []);
  assert.deepEqual(called('2C 4C 6C 8C', 'KC', true), ['flush 5']);
  assert.deepEqual(called('2C 4C 6C 8D', 'KC'), [], 'the starter never makes a flush of four');
});

test('play: fifteens, pairs, runs in any order, and thirty-one', () => {
  const now = (s: string) => playSteps(cards(s)).map((x) => `${x.kind} ${x.points}`);
  assert.deepEqual(now('7C 8D'), ['fifteen 2']);
  assert.deepEqual(now('7C 7D'), ['pair 2']);
  assert.deepEqual(now('7C 7D 7H'), ['pair 6']);
  assert.deepEqual(now('3C 3D 3H 3S'), ['pair 12']);
  assert.deepEqual(now('5C 3D 4H'), ['run 3']);
  assert.deepEqual(now('2C 5D 3H 4S 6C'), ['run 5']);
  assert.deepEqual(now('4C 5D 6H'), ['fifteen 2', 'run 3']);
  assert.deepEqual(now('4C 5D 5H 6S'), [], 'a pair in the middle breaks the run');
  assert.deepEqual(now('KC QD AH 10S'), ['thirty-one 2']);
  assert.deepEqual(now('JC KD'), [], 'tens of different ranks are no pair');
});

// `node scripts/cribbage-hands.ts` does this for all 12,994,800; its result is in RULES.md.
test('two ways of counting agree on a sample of every possible hand and crib', () => {
  const rng = createRng('cribbage-sample');
  const { ids } = playingCards;
  let above = 0;
  for (let i = 0; i < 40_000; i++) {
    const five: number[] = [];
    while (five.length < 5) {
      const c = rng.int(52);
      if (!five.includes(c)) five.push(c);
    }
    const four = five.slice(0, 4);
    for (const crib of [false, true]) {
      const shown = pointsOf(countSteps(four.map((c) => ids[c]), ids[five[4]], crib));
      assert.equal(quickCount(four, five[4], crib), shown, `${five.map((c) => ids[c])}${crib ? ' as a crib' : ''}`);
      if (shown > 12) above++;
    }
  }
  assert.ok(above > 500, 'the sample has rich hands in it');
});
