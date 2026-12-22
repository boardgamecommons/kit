import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canonicalJson, createRng, jsonEqual } from '../src/rng.ts';
import type { Json } from '../src/types.ts';

function trackedSeed(value: string): { seed: string; reads: () => number } {
  let count = 0;
  const seed = {
    [Symbol.iterator]() {
      count++;
      return value[Symbol.iterator]();
    },
  } as unknown as string;
  return { seed, reads: () => count };
}

test('createRng produces bit-for-bit identical sequences across seeded test vectors', () => {
  const vectors = [
    {
      seed: '',
      nexts: [0.5238845059648156, 0.5558483006898314, 0.14368830271996558],
      ints: [5, 55, 143],
      shuffled: ['e', 'f', 'b', 'a', 'c', 'd'],
    },
    {
      seed: 'seed-1',
      nexts: [0.6410091009456664, 0.7962560884188861, 0.9053220830392092],
      ints: [6, 79, 905],
      shuffled: ['b', 'a', 'c', 'e', 'f', 'd'],
    },
    {
      seed: 'hearts:match:42',
      nexts: [0.4424949020612985, 0.5799627979286015, 0.4693075797986239],
      ints: [4, 57, 469],
      shuffled: ['a', 'd', 'e', 'b', 'f', 'c'],
    },
    {
      seed: '🎲 unicode-seed-é-日本語',
      nexts: [0.2208982203155756, 0.08788561285473406, 0.8038864687550813],
      ints: [2, 8, 803],
      shuffled: ['e', 'f', 'c', 'd', 'a', 'b'],
    },
  ];

  for (const v of vectors) {
    const r1 = createRng(v.seed);
    assert.deepEqual([r1.next(), r1.next(), r1.next()], v.nexts, `next() parity for ${JSON.stringify(v.seed)}`);
    const r2 = createRng(v.seed);
    assert.deepEqual([r2.int(10), r2.int(100), r2.int(1000)], v.ints, `int() parity for ${JSON.stringify(v.seed)}`);
    const r3 = createRng(v.seed);
    assert.deepEqual(r3.shuffle(['a', 'b', 'c', 'd', 'e', 'f']), v.shuffled, `shuffle() parity for ${JSON.stringify(v.seed)}`);
  }
});

test('createRng defers SHA-256 seeding until the first draw', () => {
  const unused = trackedSeed('unused-seed');
  const rUnused = createRng(unused.seed);
  assert.equal(unused.reads(), 0, 'construction performs zero SHA-256 work');
  assert.deepEqual(rUnused.shuffle([]), []);
  assert.deepEqual(rUnused.shuffle(['solo']), ['solo']);
  assert.equal(unused.reads(), 0, '0- and 1-element shuffles perform zero SHA-256 work');

  const onNext = trackedSeed('seed-1');
  const rNext = createRng(onNext.seed);
  assert.equal(onNext.reads(), 0);
  assert.equal(rNext.next(), createRng('seed-1').next());
  assert.equal(onNext.reads(), 1, 'first next() seeds once');
  rNext.next();
  rNext.int(50);
  rNext.shuffle([1, 2, 3]);
  assert.equal(onNext.reads(), 1, 'subsequent draws do not re-seed');

  const onInt = trackedSeed('seed-1');
  const rInt = createRng(onInt.seed);
  assert.equal(rInt.int(100), createRng('seed-1').int(100));
  assert.equal(onInt.reads(), 1, 'first int() seeds once');

  const onShuffle = trackedSeed('seed-1');
  const rShuffle = createRng(onShuffle.seed);
  assert.deepEqual(rShuffle.shuffle(['a', 'b', 'c']), createRng('seed-1').shuffle(['a', 'b', 'c']));
  assert.equal(onShuffle.reads(), 1, 'first multi-element shuffle() seeds once');
});

test('jsonEqual matches canonicalJson equality across primitives, arrays, objects, key order, and undefined properties', () => {
  const nullProto = Object.assign(Object.create(null), { b: 2, a: 1 }) as Json;
  const values: Json[] = [
    null,
    true,
    false,
    0,
    -0,
    1,
    -1,
    3.14,
    NaN,
    Infinity,
    -Infinity,
    '',
    '0',
    'step',
    [],
    [1, 2],
    [2, 1],
    [1, [2, { b: 3, a: 4 }]],
    [1, [2, { a: 4, b: 3, c: undefined as unknown as Json }]],
    {},
    { a: undefined as unknown as Json },
    { b: undefined as unknown as Json },
    { a: null },
    { a: 1, b: 2 },
    { b: 2, a: 1 },
    { a: 1, b: 2, c: undefined as unknown as Json },
    { a: 1, b: 2, c: null },
    { a: 1 },
    nullProto,
    { '0': 1 },
    [1],
    { toString: 'custom' },
    { nested: { x: [1, { k: 'v', skip: undefined as unknown as Json }], y: true } },
    { nested: { y: true, x: [1, { k: 'v' }] } },
  ];

  for (let i = 0; i < values.length; i++) {
    for (let j = 0; j < values.length; j++) {
      const expected = canonicalJson(values[i]) === canonicalJson(values[j]);
      assert.equal(
        jsonEqual(values[i], values[j]),
        expected,
        `mismatch for values[${i}] vs values[${j}] (${canonicalJson(values[i])} vs ${canonicalJson(values[j])})`,
      );
    }
  }
});
