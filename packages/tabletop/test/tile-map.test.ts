import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tileMap, type TileEdges } from '../src/index.ts';

test('tileMap rotates edges, checks edge matching, tracks frontier and bounds', () => {
  const startEdges: TileEdges = ['city', 'road', 'field', 'road'];
  assert.deepEqual(tileMap.rotateEdges(startEdges, 0), ['city', 'road', 'field', 'road']);
  assert.deepEqual(tileMap.rotateEdges(startEdges, 1), ['road', 'city', 'road', 'field']);
  assert.deepEqual(tileMap.rotateEdges(startEdges, 2), ['field', 'road', 'city', 'road']);
  assert.deepEqual(tileMap.rotateEdges(startEdges, 3), ['road', 'field', 'road', 'city']);

  let m = tileMap.create();
  assert.deepEqual(tileMap.frontier(m), [[0, 0]]);
  assert.equal(tileMap.canPlace(m, 1, 0, startEdges, 0), false, 'first tile goes at origin');
  m = tileMap.place(m, 0, 0, 'start', startEdges, 0);
  assert.equal(tileMap.frontier(m).length, 4);

  // Straight road tile: [road, field, road, field]
  const straightRoad: TileEdges = ['road', 'field', 'road', 'field'];
  // East of (0,0) has West edge needing 'road' -> rot 1 puts road on E and W
  assert.equal(tileMap.canPlace(m, 1, 0, straightRoad, 0), false);
  assert.equal(tileMap.canPlace(m, 1, 0, straightRoad, 1), true);
  const legal = tileMap.legalPlacements(m, straightRoad);
  assert.ok(legal.some((p) => p.x === 1 && p.y === 0 && p.rot === 1));
  assert.ok(legal.some((p) => p.x === 0 && p.y === 1 && p.rot === 1));

  m = tileMap.place(m, 1, 0, 'r1', straightRoad, 1);
  assert.deepEqual(tileMap.bounds(m), { minX: 0, maxX: 1, minY: 0, maxY: 0 });
  assert.deepEqual(JSON.parse(JSON.stringify(m)), m);
});

test('majority returns tied leaders and ignores zeroes', () => {
  assert.deepEqual(tileMap.majority({ s0: 0, s1: 0 }), []);
  assert.deepEqual(tileMap.majority({ s0: 2, s1: 1, s2: 2 }), ['s0', 's2']);
  assert.deepEqual(tileMap.majority({ s0: 1, s1: 3 }), ['s1']);
});
