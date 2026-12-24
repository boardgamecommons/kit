// The shared bot search, on games small enough to know the answer.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRng } from '@boardgamecommons/core';
import { search, type Duel } from '../src/index.ts';

/** Take one, two or three; whoever takes the last wins. The answer is to leave a multiple of four. */
const nim: Duel<number, number> = {
  moves: (n) => [1, 2, 3].filter((k) => k <= n),
  after: (n, k) => n - k,
  score: (_, over) => (over ? -1000 : 0),
};

test('it finds the winning move, and the same one from the same seed', () => {
  for (const n of [5, 6, 7, 9, 10, 11, 13, 18]) assert.equal(search(nim, n, { budget: 20_000, rng: createRng(`n${n}`) }), n % 4, `from ${n}`);
  const plays = () => Array.from({ length: 30 }, (_, i) => search(nim, 8 + i, { budget: 40, slip: 0.5, rng: createRng(`same-${i}`) }));
  assert.deepEqual(plays(), plays());
});

test('it looks at no more positions than it was given', () => {
  for (const budget of [1, 10, 500]) {
    let seen = 0;
    const counted: Duel<number, number> = { ...nim, moves: (n) => (seen++, nim.moves(n)) };
    assert.ok([1, 2, 3].includes(search(counted, 40, { budget, rng: createRng('few') })!));
    assert.ok(seen <= budget + 1, `${seen} positions with a budget of ${budget}`);
  }
});

test('it takes the shorter win, and puts a loss off', () => {
  // Each place leads to others; a dead end is lost for whoever stands there.
  const road = (ways: Record<string, string[]>): Duel<string, string> => ({ moves: (at) => ways[at] ?? [], after: (_, to) => to, score: (_, over) => (over ? -1000 : 0) });
  const win = road({ start: ['long', 'now'], long: ['l2'], l2: ['l3'] });
  const loss = road({ start: ['quick', 'slow'], quick: ['end'], slow: ['s2'], s2: ['s3'], s3: ['end'] });
  for (let i = 0; i < 10; i++) {
    assert.equal(search(win, 'start', { budget: 1000, rng: createRng(`w${i}`) }), 'now');
    assert.equal(search(loss, 'start', { budget: 1000, rng: createRng(`l${i}`) }), 'slow');
  }
});

test('it plays captures through before it scores', () => {
  // Taking the bait looks good one move ahead, and loses more on the next.
  const worth: Record<string, number> = { start: 0, bait: -3, quiet: 0, trap: -9 };
  const bait: Duel<string, string> = {
    moves: (at) => ({ start: ['bait', 'quiet'], bait: ['trap', 'pass'], quiet: ['pass'], trap: ['pass'] })[at] ?? [],
    after: (_, to) => to,
    score: (at) => worth[at] ?? 0,
    loud: (_, to) => to === 'trap' || to === 'bait',
  };
  assert.equal(search(bait, 'start', { budget: 100, depth: 1, rng: createRng('b') }), 'quiet');
  assert.equal(search({ ...bait, loud: undefined }, 'start', { budget: 100, depth: 1, rng: createRng('b') }), 'bait');
});

test('it stops at a draw, and says when there is nothing to play', () => {
  const circle: Duel<number, number> = { moves: () => [0, 1], after: (n, k) => n + k, score: () => 5, drawn: (n) => n > 2 };
  assert.ok(search(circle, 0, { budget: 200, rng: createRng('d') }) !== undefined);
  assert.equal(search(nim, 0, { budget: 10, rng: createRng('none') }), undefined);
});
