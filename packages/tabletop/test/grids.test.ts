import { test } from 'node:test';
import assert from 'node:assert/strict';
import { graphMap, hexGrid, squareGrid } from '../src/index.ts';

const sorted = (ps: number[][]) => ps.map(String).sort();

test('square grid bounds and neighbours', () => {
  const g = squareGrid.create(3, 2);
  assert.ok(squareGrid.inBounds(g, 2, 1));
  assert.ok(!squareGrid.inBounds(g, 3, 0) && !squareGrid.inBounds(g, -1, 0) && !squareGrid.inBounds(g, 0, 2));
  assert.deepEqual(sorted(squareGrid.neighbours(g, 0, 0)), ['0,1', '1,0']);
  assert.equal(squareGrid.neighbours(g, 1, 0, true).length, 5);
});

test('set returns a new grid', () => {
  const g = squareGrid.create(2, 2);
  const g2 = squareGrid.set(g, 1, 0, 'a');
  assert.equal(squareGrid.get(g2, 1, 0), 'a');
  assert.equal(squareGrid.get(g, 1, 0), null);
});

test('groups join equal orthogonal cells only, and skip empties', () => {
  let g = squareGrid.create(3, 3);
  for (const [x, y] of [[0, 0], [1, 0], [2, 2], [1, 1]]) g = squareGrid.set(g, x, y, 'a');
  g = squareGrid.set(g, 0, 2, 'b');
  const groups = squareGrid.groups(g);
  const sizes = groups.map((x) => `${x.value}${x.cells.length}`).sort();
  assert.deepEqual(sizes, ['a1', 'a3', 'b1']); // (2,2) is not joined to (1,1) diagonally
});

test('hex neighbours: six in the middle, fewer at corners', () => {
  const g = hexGrid.create(11);
  assert.equal(hexGrid.neighbours(g, 5, 5).length, 6);
  assert.deepEqual(sorted(hexGrid.neighbours(g, 0, 0)), ['0,1', '1,0']);
  assert.deepEqual(sorted(hexGrid.neighbours(g, 10, 0)), ['10,1', '9,0', '9,1']);
  assert.ok(!hexGrid.inBounds(g, 11, 0));
});

test('hex connection runs along a chain and breaks on a gap or another owner', () => {
  let g = hexGrid.create(4);
  for (let r = 0; r < 4; r++) g = hexGrid.set(g, 1, r, 'x');
  assert.ok(hexGrid.connected(g, 'x', 'top', 'bottom'));
  assert.ok(!hexGrid.connected(g, 'x', 'left', 'right'));
  assert.ok(!hexGrid.connected(g, 'o', 'top', 'bottom'));
  assert.ok(!hexGrid.connected(hexGrid.set(g, 1, 2, 'o'), 'x', 'top', 'bottom'));
});

test('hex connection uses the diagonal neighbours (q+1, r-1)', () => {
  let g = hexGrid.create(3);
  for (const [q, r] of [[2, 0], [1, 1], [0, 2]]) g = hexGrid.set(g, q, r, 'x');
  assert.ok(hexGrid.connected(g, 'x', 'top', 'bottom'));
  assert.ok(hexGrid.connected(g, 'x', 'left', 'right'));
  assert.ok(!hexGrid.connected(hexGrid.set(g, 1, 1, null), 'x', 'top', 'bottom'));
});

test('graph neighbours and shortest path', () => {
  const g = graphMap.create(['a', 'b', 'c', 'd', 'e'], [['a', 'b'], ['b', 'c'], ['a', 'd'], ['d', 'c']]);
  assert.deepEqual(graphMap.neighbours(g, 'a').sort(), ['b', 'd']);
  assert.equal(graphMap.shortestPath(g, 'a', 'c')?.length, 3);
  assert.deepEqual(graphMap.shortestPath(g, 'a', 'a'), ['a']);
  assert.equal(graphMap.shortestPath(g, 'a', 'e'), null);
  assert.deepEqual(graphMap.shortestPath(graphMap.create(['p', 'q'], [['p', 'q']]), 'q', 'p'), ['q', 'p']);
});
