// Pointing at a hex shows what a stone there would join, the goal edges it reaches included.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadModel } from './load-model.ts';

const { group } = await loadModel();
const board = (n: number, stones: Record<string, string>) => ({ board: { n, cells: Array.from({ length: n * n }, (_, i) => stones[`${i % n},${Math.floor(i / n)}`] ?? null) }, seats: ['a', 'b'] });

test('a stone that bridges two groups lights both, and both goal edges', () => {
  const v = board(3, { '1,0': 'a', '1,2': 'a', '0,1': 'b' });
  assert.deepEqual(group(v, 1, 1, 'a').sort(), ['cell:1,0', 'cell:1,1', 'cell:1,2', 'rail:bottom', 'rail:top']);
});

test("a stone on the rival's edge lights only itself, and rival stones never join", () => {
  const v = board(5, { '1,2': 'b' });
  assert.deepEqual(group(v, 0, 2, 'a'), ['cell:0,2']);
  assert.deepEqual(group(v, 0, 2, 'b').sort(), ['cell:0,2', 'cell:1,2', 'rail:left']);
});
