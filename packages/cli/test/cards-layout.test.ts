import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { build } from 'esbuild';
import type { Frame, GameEvent, SeatId, ToGame } from '@boardgamecommons/core';
import type { TableScene } from '../templates/cards/ui/model.ts';

type LoadedModel = {
  model: (msg: ToGame, narrow: boolean) => TableScene;
  describeEvent: (event: GameEvent, seatNames: Record<SeatId, string>) => string | null;
};

let cachedModel: Promise<LoadedModel> | null = null;
function loadModel(): Promise<LoadedModel> {
  if (cachedModel) return cachedModel;
  cachedModel = (async () => {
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
    return { model: mod.model, describeEvent: mod.describeEvent };
  })();
  return cachedModel;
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
  const { model } = await loadModel();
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

test('cards template model formats seatNames and falls back cleanly when seatNames is omitted', async () => {
  const { model } = await loadModel();

  // Custom seatNames appear on opponent plates, canvas labels, waiting status, and winner status.
  const customMsg = makeMsg(3);
  customMsg.frame.bots = ['p2'];
  customMsg.frame.activeSeats = ['p1'];
  customMsg.frame.seatNames = { p0: 'Ignored Self', p1: 'Maya', p2: 'Sparky' };
  const customScene = model(customMsg, false);

  assert.equal(customScene.status, 'Waiting for Maya…');
  assert.equal(customScene.items.find((i) => i.id === 'seat:p1')?.label, 'Maya: 4 cards, 2 points');
  assert.equal(customScene.items.find((i) => i.id === 'seat:p2')?.label, 'Sparky: 4 cards, 4 points');
  assert.match(customScene.labels?.find((l) => l.id === 'name:p1')?.text ?? '', /Maya$/);
  assert.match(customScene.labels?.find((l) => l.id === 'name:p2')?.text ?? '', /Sparky$/);
  assert.match(customScene.labels?.find((l) => l.id === 'you')?.text ?? '', /You$/);

  customMsg.frame.activeSeats = [];
  customMsg.frame.outcome = { winners: ['p1'], scores: { p0: 0, p1: 2, p2: 4 } };
  assert.equal(model(customMsg, false).status, 'Game over: Maya wins with 2 points.');

  // When seatNames is omitted: You (with plural verb agreement), Bot 1, and Open seat.
  const fallbackMsg = makeMsg(3);
  fallbackMsg.frame.bots = ['p2'];
  fallbackMsg.frame.activeSeats = ['p2'];
  delete fallbackMsg.frame.seatNames;
  const fallbackScene = model(fallbackMsg, false);

  assert.equal(fallbackScene.status, 'Waiting for Bot 1…');
  assert.equal(fallbackScene.items.find((i) => i.id === 'seat:p1')?.label, 'Open seat: 4 cards, 2 points');
  assert.equal(fallbackScene.items.find((i) => i.id === 'seat:p2')?.label, 'Bot 1: 4 cards, 4 points');
  assert.match(fallbackScene.labels?.find((l) => l.id === 'name:p1')?.text ?? '', /Open seat$/);
  assert.match(fallbackScene.labels?.find((l) => l.id === 'name:p2')?.text ?? '', /Bot 1$/);

  fallbackMsg.frame.activeSeats = [];
  fallbackMsg.frame.outcome = { winners: ['p0'], scores: { p0: 6, p1: 2, p2: 4 } };
  (fallbackMsg.frame.view as { scores: Record<string, number> }).scores = { p0: 6, p1: 2, p2: 4 };
  assert.equal(model(fallbackMsg, false).status, 'Game over: You win with 6 points.');
});

test('cards template describeEvent formats play and draw events and handles edge cases', async () => {
  const { describeEvent } = await loadModel();
  const seatNames = { s0: 'You', s1: 'Maya' };

  assert.equal(describeEvent({ type: 'play', seat: 's0', card: 'card-01', points: 1 }, seatNames), 'played Ember Spark (+1 pt)');
  assert.equal(describeEvent({ type: 'play', seat: 's1', card: 'card-02', points: 4 }, seatNames), 'played Ember Torch (+4 pts)');
  assert.equal(describeEvent({ type: 'play', seat: 's0', card: 'card-05' }, seatNames), 'played Tide Ripple');
  assert.equal(describeEvent({ type: 'play', seat: 's0', card: 'custom-99', points: 3 }, seatNames), 'played custom-99 (+3 pts)');
  assert.equal(describeEvent({ type: 'play', seat: 's0', points: 2 }, seatNames), null);
  assert.equal(describeEvent({ type: 'play', seat: 's0', card: '' }, seatNames), null);

  assert.equal(describeEvent({ type: 'draw', seat: 's0', card: 'card-08', visibleTo: ['s0'] }, seatNames), 'drew Tide Kraken');
  assert.equal(describeEvent({ type: 'draw', seat: 's0', card: 'custom-99', visibleTo: ['s0'] }, seatNames), 'drew custom-99');
  assert.equal(describeEvent({ type: 'draw', seat: 's0' }, seatNames), null);
  assert.equal(describeEvent({ type: 'draw', seat: 's0', card: 42 }, seatNames), null);

  assert.equal(describeEvent({ type: 'turn-timeout', seat: 's1' }, seatNames), null);
  assert.equal(describeEvent({ type: 'unknown' }, seatNames), null);
});

