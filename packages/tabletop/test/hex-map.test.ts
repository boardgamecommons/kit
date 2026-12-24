import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hexMap } from '../src/index.ts';

test('radius 2 hexMap has Catan topology: 19 hexes, 54 vertices, 72 edges, 30 coastal edges', () => {
  const m = hexMap.create(2);
  assert.equal(m.hexes.length, 19);
  assert.equal(hexMap.vertexIds(m).length, 54);
  assert.equal(hexMap.edgeIds(m).length, 72);
  assert.equal(hexMap.coastalEdges(m).length, 30);
  // Every hex has 6 distinct vertices and 6 distinct edges
  for (const h of m.hexes) {
    assert.equal(new Set(m.hexVertices[h.id]).size, 6);
    assert.equal(new Set(m.hexEdges[h.id]).size, 6);
  }
  // Plain JSON round-trip
  assert.deepEqual(JSON.parse(JSON.stringify(m)), m);
});

test('radius 0 and 1 hexMap counts and invalid radius guard', () => {
  const r0 = hexMap.create(0);
  assert.equal(r0.hexes.length, 1);
  assert.equal(hexMap.vertexIds(r0).length, 6);
  assert.equal(hexMap.edgeIds(r0).length, 6);
  const r1 = hexMap.create(1);
  assert.equal(r1.hexes.length, 7);
  assert.equal(hexMap.vertexIds(r1).length, 24);
  assert.equal(hexMap.edgeIds(r1).length, 30);
  assert.throws(() => hexMap.create(-1), /non-negative/);
});

test('longestPath measures continuous roads, rings, branches and opponent-blocked vertices', () => {
  const m = hexMap.create(1);
  // All 6 edges around the centre hex form a 6-edge cycle
  const ring = m.hexEdges['h:0,0'];
  assert.equal(hexMap.longestPath(m, ring), 6);

  // Blocking one vertex in the ring still allows a path of 6 starting and ending at that vertex
  const v0 = m.hexVertices['h:0,0'][0];
  assert.equal(hexMap.longestPath(m, ring, [v0]), 6);

  // Blocking two opposite vertices splits the 6-ring into two paths of length 3
  const v3 = m.hexVertices['h:0,0'][3];
  assert.equal(hexMap.longestPath(m, ring, [v0, v3]), 3);

  // Empty roads -> 0
  assert.equal(hexMap.longestPath(m, []), 0);
});

test('coastal edges form a continuous loop at every radius', () => {
  for (const radius of [0, 1, 2, 5]) {
    const map = hexMap.create(radius);
    const coast = hexMap.coastalEdges(map);
    assert.equal(new Set(coast).size, 6 + 12 * radius);
    coast.forEach((id, i) => {
      const a = map.edges[id], b = map.edges[coast[(i + 1) % coast.length]];
      assert.ok([a.a, a.b].some(v => v === b.a || v === b.b));
    });
  }
});
