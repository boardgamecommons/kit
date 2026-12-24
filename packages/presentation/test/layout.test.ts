import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fitBounds, handLayout, hexLayout, hexPoint } from '../src/layout.ts';

test('a hand is centred, keeps its order and never leaves its width, from 0 to 20 cards', () => {
  const card = { w: 80, h: 110 };
  for (let n = 0; n <= 20; n++)
    for (const perRow of [undefined, 7]) {
      const places = handLayout(n, { x: 200, bottom: 600, width: 380, card, perRow });
      assert.equal(places.length, n);
      if (!n) continue;
      const row = places.slice(0, perRow ?? n);
      assert.ok(Math.abs((row[0].x + row.at(-1)!.x + card.w) / 2 - 200) < 1e-6, `${n} cards are centred`);
      for (const p of places) assert.ok(p.x >= 10 - 1e-6 && p.x + card.w <= 390 + 1e-6 && p.y + card.h <= 600 + 1e-6, `${n} cards stay inside`);
      for (let i = 1; i < row.length; i++) assert.ok(row[i].x > row[i - 1].x);
    }
});

test('a fanned hand dips and turns evenly at both ends', () => {
  const p = handLayout(9, { x: 0, bottom: 100, width: 900, card: { w: 60, h: 90 }, arc: 12, spread: 6 });
  assert.equal(p[4].tilt, 0);
  assert.ok(Math.abs(p[0].tilt + p[8].tilt) < 1e-9 && p[8].tilt > 0);
  assert.ok(p[0].y > p[4].y && Math.abs(p[0].y - p[8].y) < 1e-9);
});

test('hex targets tile the board: neighbours touch and none overlap, whichever way the cells point', () => {
  for (const top of ['pointy', 'flat'] as const) {
    const hex = hexLayout({ radius: 20, x: 0, y: 0, top });
    const cells = Array.from({ length: 25 }, (_, i) => ({ at: `${i % 5},${Math.floor(i / 5)}`, ...hex.box(i % 5, Math.floor(i / 5)) }));
    for (const a of cells)
      for (const b of cells) {
        if (a === b) continue;
        const over = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > 1e-6 && Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > 1e-6;
        assert.ok(!over, `${top}: ${a.at} and ${b.at} overlap`);
      }
    const [ax, ay] = hex.centre(0, 0);
    for (const [q, r] of [[1, 0], [0, 1], [-1, 1]]) {
      const [bx, by] = hex.centre(q, r);
      assert.ok(Math.abs(Math.hypot(bx - ax, by - ay) - 20 * Math.sqrt(3)) < 1e-9, `${top}: ${q},${r} is one step away`);
    }
  }
});

test('hexPoint matches hexLayout corners for pointy-top hexes', () => {
  const opts = { radius: 40, x: 300, y: 200, top: 'pointy' as const };
  const hex = hexLayout(opts);
  const corners = hex.corners(1, -1);
  // Centre of (1, -1) in integer sub-grid is cx = 2*1 + (-1) = 1, cy = 3*(-1) = -3
  const offsets: [number, number][] = [[0, -2], [1, -1], [1, 1], [0, 2], [-1, 1], [-1, -1]];
  for (let i = 0; i < 6; i++) {
    const [px, py] = hexPoint(1 + offsets[i][0], -3 + offsets[i][1], opts);
    assert.ok(Math.abs(px - corners[i][0]) < 1e-6 && Math.abs(py - corners[i][1]) < 1e-6, `corner ${i} matches`);
  }
});

test('fitBounds centres a dynamic grid inside the viewport and clamps to maxCell', () => {
  const small = fitBounds({ minX: 0, maxX: 0, minY: 0, maxY: 0 }, { x: 0, y: 0, w: 600, h: 400, maxCell: 90 });
  assert.equal(small.cell, 90);
  const box = small.at(0, 0);
  assert.equal(box.x, 255);
  assert.equal(box.y, 155);

  const wide = fitBounds({ minX: -2, maxX: 3, minY: -1, maxY: 1 }, { x: 10, y: 20, w: 620, h: 420, pad: 10, maxCell: 120 });
  assert.equal(wide.cell, 100);
  assert.equal(wide.at(-2, -1).x, 20);
  assert.equal(wide.at(3, 1).x + wide.cell, 620);
});

test('flat projection preserves the axial coordinates of every corner', () => {
  const opts = { radius: 31, x: 47, y: 63, top: 'flat' as const };
  for (let q = -2; q <= 2; q++) for (let r = -2; r <= 2; r++) {
    const corners = hexLayout(opts).corners(q, r);
    for (const [dx, dy] of [[0,-2],[1,-1],[1,1],[0,2],[-1,1],[-1,-1]]) {
      const [x, y] = hexPoint(2*q + r + dx, 3*r + dy, opts);
      assert.ok(corners.some(([cx, cy]) => Math.hypot(x-cx, y-cy) < 1e-6));
    }
  }
});
