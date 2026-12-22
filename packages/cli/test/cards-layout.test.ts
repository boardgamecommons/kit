import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { build } from 'esbuild';
import type { Frame, ToGame } from '@boardgamecommons/core';
import type { TableScene } from '../templates/cards/ui/model.ts';

async function loadModel(): Promise<(msg: ToGame, narrow: boolean) => TableScene> {
  const entry = resolve(import.meta.dirname, '../templates/cards/ui/model.ts');
  const res = await build({
    entryPoints: [entry],
    bundle: true,
    format: 'esm',
    write: false,
    loader: { '.css': 'empty', '.wav': 'dataurl' },
  });
  const code = res.outputFiles[0].text;
  const mod = await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
  return mod.model;
}

function makeMsg(seatCount: number): ToGame {
  const seats = Array.from({ length: seatCount }, (_, i) => `p${i}`);
  const handSizes = Object.fromEntries(seats.map((s) => [s, 4]));
  const scores = Object.fromEntries(seats.map((s, i) => [s, i * 2]));
  const frame: Frame = {
    version: 'v1',
    seq: 1,
    seat: seats[0],
    seats,
    bots: seats.slice(1),
    activeSeats: [seats[0]],
    legalMoves: [{ kind: 'play', card: 'c0' }],
    canUndo: false,
    view: { hand: ['c0', 'c1', 'c2', 'c3'], handSizes, deckSize: 20, last: null, scores },
    outcome: null,
    log: [],
  };
  return { t: 'frame', frame, pending: null };
}

function overlaps(a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

test('cards template opponent plates have positive gaps and never overlap for 2 to 8 seats at 1200 and 420 wide', async () => {
  const model = await loadModel();
  for (const narrow of [false, true]) {
    const expectedWidth = narrow ? 420 : 1200;
    for (let seatCount = 2; seatCount <= 8; seatCount++) {
      const scene = model(makeMsg(seatCount), narrow);
      assert.equal(scene.width, expectedWidth);

      const plates = scene.items.filter((i) => i.kind === 'seat');
      assert.equal(plates.length, seatCount - 1, `seats=${seatCount}, narrow=${narrow}`);

      // Every plate stays within horizontal and vertical bounds with positive margins.
      for (const p of plates) {
        assert.ok(p.x > 0, `plate ${p.id} x=${p.x} > 0 (seats=${seatCount}, narrow=${narrow})`);
        assert.ok(p.x + p.w < scene.width, `plate ${p.id} right=${p.x + p.w} < ${scene.width}`);
        assert.ok(p.y > 0 && p.y + p.h < scene.height, `plate ${p.id} within scene height`);
      }

      // Plates on the same row have positive horizontal gaps; plates on different rows have positive vertical gaps.
      for (let i = 0; i < plates.length; i++) {
        for (let j = i + 1; j < plates.length; j++) {
          const a = plates[i];
          const b = plates[j];
          assert.ok(!overlaps(a, b), `plates ${a.id} and ${b.id} do not overlap (seats=${seatCount}, narrow=${narrow})`);
          if (a.y === b.y) {
            const [left, right] = a.x < b.x ? [a, b] : [b, a];
            assert.ok(right.x - (left.x + left.w) > 0, `positive horizontal gap between ${left.id} and ${right.id}`);
          } else {
            const [top, bottom] = a.y < b.y ? [a, b] : [b, a];
            assert.ok(bottom.y - (top.y + top.h) > 0, `positive vertical gap between ${top.id} and ${bottom.id}`);
          }
        }
      }

      // Opponent plates never overlap the deck, played card, drop zone, or hand cards.
      const others = scene.items.filter((i) => i.kind !== 'seat');
      for (const p of plates) {
        for (const o of others) {
          assert.ok(!overlaps(p, o), `plate ${p.id} does not overlap ${o.id} (seats=${seatCount}, narrow=${narrow})`);
        }
      }
    }
  }
});
