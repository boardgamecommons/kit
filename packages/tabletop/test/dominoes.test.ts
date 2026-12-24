import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dominoes } from '../src/index.ts';

test('a set has every pair of numbers once, and its pips add up', () => {
  for (const [most, count, total] of [[6, 28, 168], [9, 55, 495]]) {
    const set = dominoes.set(most);
    assert.equal(set.length, count);
    assert.equal(new Set(set).size, count);
    assert.equal(dominoes.pips(set), total);
    assert.equal(set.filter(dominoes.isDouble).length, most + 1);
    assert.ok(set.every((t) => dominoes.numbers(t)[0] >= dominoes.numbers(t)[1]));
    assert.deepEqual([...set].reverse().sort(dominoes.compare), set);
  }
});

test('a line grows at both ends, and the numbers that touch are the same', () => {
  let line = dominoes.lead('6-4');
  assert.deepEqual(dominoes.ends(line), { left: 6, right: 4 });
  assert.equal(dominoes.open(line), 10, 'a tile alone counts once');
  line = dominoes.join(line, '6-6', 'left')!;
  assert.deepEqual([line.first, dominoes.open(line)], [1, 16], 'a double at an end counts both halves');
  line = dominoes.join(line, '4-1', 'right')!;
  line = dominoes.join(line, '6-1', 'left')!;
  assert.deepEqual(line.tiles.map((t) => [t.left, t.right]), [[1, 6], [6, 6], [6, 4], [4, 1]]);
  assert.deepEqual([line.first, dominoes.open(line)], [2, 2]);
  assert.deepEqual(dominoes.fits(line, '5-1'), ['left', 'right']);
  assert.deepEqual(dominoes.fits(line, '6-4'), []);
  assert.equal(dominoes.join(line, '6-4', 'left'), null);
  assert.equal(dominoes.open(dominoes.lead('5-5')), 10);
  assert.deepEqual([dominoes.ends(dominoes.line()), dominoes.fits(dominoes.line(), '5-1'), dominoes.open(dominoes.line())], [null, [], 0]);
});
