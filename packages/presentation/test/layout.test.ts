import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handLayout, hexLayout } from '../src/layout.ts';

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
