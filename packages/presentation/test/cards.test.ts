// Cards that handle like cards: how they glide, land, lean and make room. The engine is plain numbers, so there is no browser and no clock.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cardFeel } from '../src/card-table.ts';
import { Hand } from '../src/hand.ts';
import { LEAN } from '../src/lean.ts';
import { Motion, type SyncOptions } from '../src/motion.ts';
import type { Item, Scene } from '../src/scene.ts';

const item = (id: string, x: number, y: number, more: Partial<Item> = {}): Item => ({ id, kind: 'card', x, y, w: 100, h: 140, label: id, ...more });
const scene = (...items: Item[]): Scene => ({ width: 1200, height: 700, status: '', items });
const opts = (more: Partial<SyncOptions> = {}): SyncOptions => ({ move: true, drag: null, hover: null, height: () => 1, ...cardFeel, ...more });
const pose = (m: Motion, id: string) => m.poses().find((p) => p.id === id)!;
const rest = (m: Motion, ms = 16) => {
  for (let i = 0; i < 300 && m.busy; i++) m.tick(ms);
  assert.ok(!m.busy, 'it comes to rest');
};
const fan = (n = 7, more: (i: number) => Partial<Item> = () => ({ moveIndex: 0 })) => scene(...Array.from({ length: n }, (_, i) => item(`hand:${i}`, 300 + i * 70, 540, { piece: `card:${i}`, ...more(i) })));
const seat = item('seat:s1', 0, 100, { kind: 'seat' });

test('at 12 frames a second a card lands in the same place, touches down once and goes to sleep', () => {
  for (const ms of [1000 / 12, 1000 / 60]) {
    const m = new Motion();
    m.sync(scene(seat), null, opts());
    m.sync(scene(seat, item('trick:s1', 500, 250, { from: 'seat:s1' })), scene(seat), opts());
    let last = 0;
    for (let i = 0; i < 200 && m.busy; i++) {
      m.tick(ms);
      const { x } = pose(m, 'trick:s1');
      assert.ok(x >= last && x <= 550, `${ms}: ${last} then ${x}`);
      last = x;
    }
    assert.ok(!m.busy);
    const { x, y, up, scale, lean, flip, sheen } = pose(m, 'trick:s1');
    assert.deepEqual({ x, y, up, scale, lean, flip, sheen }, { x: 550, y: 320, up: 0, scale: 1, lean: { x: 0, y: 0 }, flip: 0, sheen: undefined });
    assert.deepEqual(m.landings.map((l) => [l.id, l.mine]), [['trick:s1', false]]);
  }
});

test('a card somebody plays comes out face down and turns over on the way, and never shows both sides', () => {
  const m = new Motion();
  m.sync(scene(seat), null, opts());
  m.sync(scene(seat, item('trick:s1', 500, 250, { from: 'seat:s1' })), scene(seat), opts());
  assert.equal(pose(m, 'trick:s1').item.side, 'back');
  let turned = false;
  while (m.busy) {
    m.tick(16);
    const { item: shown, flip } = pose(m, 'trick:s1');
    if (shown.side !== 'back') turned = true;
    assert.equal(shown.side === 'back', !turned);
    assert.ok(turned ? flip! <= 0 : flip! >= 0 && flip! <= 90);
  }
  assert.ok(turned);
});

test('a card dropped by hand lies there: the rules answering does not move it, lift it or sound it again', () => {
  const hand = scene(item('hand:7', 500, 540, { piece: 'card:7', draggable: true, swing: true, moveIndex: 0, move: { play: 7 } }), item('table', 0, 0, { kind: 'zone', w: 1200, h: 500, dropTarget: true, rest: { x: 510, y: 250, w: 100, h: 140, tilt: -2 } }));
  const m = new Motion();
  m.sync(hand, null, opts());
  const h = new Hand();
  h.lift(hand.items[0], { x: 550, y: 600, fromX: 550, fromY: 600, touch: false, unit: 1, still: false });
  for (let i = 1; i <= 12; i++) {
    h.move(550, 600 - i * 18, i * 16);
    h.step(16, hand);
    m.sync(hand, hand, opts({ drag: h.now() }));
    m.tick(16);
  }
  assert.ok(h.now()!.vy! < -500, 'carried upwards');
  const before = pose(m, 'card:7').y;
  const done = h.release(200, hand)!;
  h.lay(done.item, done.target!);
  m.sync(hand, hand, opts({ drag: h.now() }));
  m.tick(16);
  assert.ok(before - pose(m, 'card:7').y > 5, 'it goes on as fast as the hand was moving');
  rest(m);
  assert.deepEqual(m.landings.splice(0).map((l) => l.mine), [true]);
  // The answer names it as a card of the trick, in the same place.
  const answered = scene(item('trick:s0', 510, 250, { piece: 'card:7', tilt: -2 }));
  m.sync(answered, hand, opts({ drag: h.now() }));
  const seen = new Set<string>();
  do {
    m.tick(16);
    const { x, y, up, tilt, scale } = pose(m, 'card:7');
    seen.add(JSON.stringify([x, y, up, tilt, scale]));
  } while (m.busy);
  assert.deepEqual([...seen], [JSON.stringify([560, 320, 0, -2, 1])]);
  assert.equal(m.landings.length, 0);
});

test('under a finger a card leans away and its neighbours make room, each less than the last, and all of it goes back', () => {
  const m = new Motion();
  const s = fan();
  m.sync(s, null, opts());
  const at = m.poses().map((p) => p.x);
  m.reach({ id: 'hand:3', x: 300 + 210 + 100, y: 540, down: false });
  rest(m);
  const moved = m.poses().map((p, i) => p.x - at[i]);
  assert.equal(moved[3], 0, 'the card itself stays under the finger');
  assert.ok(moved[4] > moved[5] && moved[5] > moved[6] && moved[6] > 0, String(moved));
  assert.ok(Math.abs(moved[4] - 2 * moved[5]) < 1e-9 && Math.abs(moved[4] + moved[2]) < 1e-9, 'by one over the distance');
  const leans = m.poses().map((p) => p.lean!);
  assert.ok(leans[3].x > 0 && leans[3].y > 0 && leans[4].y > 0 && leans[4].y < leans[3].y && leans[5].y < leans[4].y / 2, JSON.stringify(leans));
  for (const l of leans) assert.ok(Math.max(Math.abs(l.x), Math.abs(l.y)) <= LEAN);
  assert.ok(pose(m, 'card:3').up > 0);
  m.reach(null);
  rest(m);
  assert.deepEqual(m.poses().map((p) => [p.x, p.up, p.lean, p.sheen]), at.map((x) => [x, 0, { x: 0, y: 0 }, undefined]));
});

test('the light is under the finger at once, while the card still catches up', () => {
  const m = new Motion();
  m.sync(fan(), null, opts());
  m.reach({ id: 'hand:3', x: 560, y: 610, down: false });
  rest(m);
  m.reach({ id: 'hand:3', x: 610, y: 610, down: false });
  m.tick(1);
  const { sheen, lean } = pose(m, 'card:3');
  assert.equal(sheen!.x, 1);
  assert.ok(lean!.y < 2, `not yet leaning: ${lean!.y}`);
});

test('a press gives to 0.96 within 120 ms and springs back', () => {
  const m = new Motion();
  m.sync(fan(), null, opts());
  m.reach({ id: 'hand:3', x: 560, y: 610, down: true });
  for (let t = 0; t < 120; t += 10) m.tick(10);
  assert.ok(Math.abs(pose(m, 'card:3').scale - 0.96) < 0.003, String(pose(m, 'card:3').scale));
  m.reach(null);
  rest(m);
  assert.equal(pose(m, 'card:3').scale, 1);
});

test('nothing in a fan is pushed off the edge of the table', () => {
  const m = new Motion();
  const s = { ...fan(), width: 822 };
  m.sync(s, null, opts());
  m.reach({ id: 'hand:3', x: 560, y: 610, down: false });
  rest(m);
  assert.ok(Math.max(...m.poses().map((p) => p.x + 50)) <= 822);
});

test('with less motion a finger moves nothing, a card is simply there, and it is still heard', () => {
  const m = new Motion();
  const still = opts({ move: false });
  const s = fan();
  m.sync(s, null, still);
  const at = JSON.stringify(m.poses());
  m.reach({ id: 'hand:3', x: 610, y: 545, down: true });
  m.refuse('hand:3');
  m.tick(16);
  const calm = m.poses().map((p) => ({ x: p.x, scale: p.scale, lean: p.lean, flip: p.flip, sheen: p.sheen }));
  assert.deepEqual(calm, (JSON.parse(at) as typeof calm).map((p) => ({ x: p.x, scale: 1, lean: { x: 0, y: 0 }, flip: 0, sheen: undefined })));
  m.sync(scene(...s.items.slice(1), item('trick:s0', 500, 250, { piece: 'card:0' })), s, still);
  assert.deepEqual([pose(m, 'card:0').x, m.busy], [550, false]);
  assert.equal(m.landings.length, 1);
});

test('a deal is quiet, and a player who has seen enough can finish it', () => {
  const m = new Motion();
  const s = scene(seat, ...fan(13, () => ({ from: 'seat:s1' })).items);
  m.sync(scene(seat), null, opts());
  m.sync(s, scene(seat), opts());
  m.tick(100);
  assert.ok(m.busy);
  m.finish();
  assert.ok(!m.busy);
  assert.deepEqual(m.poses().filter((p) => p.id !== 'seat:s1').map((p) => [p.x, p.alpha, p.flip, p.item.side]), s.items.slice(1).map((i) => [i.x + 50, 1, 0, undefined]));
  assert.equal(m.landings.length, 0);
});

test('finishing leaves the card in the hand where it is', () => {
  const m = new Motion();
  const s = fan();
  m.sync(s, null, opts());
  m.sync(s, s, opts({ drag: { id: 'hand:2', dx: 40, dy: -90, vx: 0, vy: 0 } }));
  m.finish();
  assert.deepEqual([pose(m, 'card:2').x, pose(m, 'card:2').y], [530, 520]);
});

test('a refused card shakes its head sideways and ends where it was', () => {
  const m = new Motion();
  m.sync(fan(), null, opts());
  m.refuse('hand:3');
  const seen: number[] = [];
  while (m.busy) m.tick(16), seen.push(pose(m, 'card:3').x - 560);
  assert.ok(Math.max(...seen) > 3 && Math.min(...seen) < -3 && Math.max(...seen.map(Math.abs)) < 10, String(seen));
  assert.equal(seen.at(-1), 0);
});

test('a piece that is not a card has none of this', () => {
  const m = new Motion();
  const s = scene(item('stone', 0, 0, { kind: 'stone' }));
  m.sync(s, null, opts());
  m.reach({ id: 'stone', x: 90, y: 10, down: true });
  rest(m);
  const p = pose(m, 'stone');
  assert.deepEqual([p.x, p.scale, p.lean, p.sheen], [50, 1, undefined, undefined]);
});

test('revealing dummy can move a dropped card to a new trick layout without a second slap', () => {
  for (const move of [true, false]) {
    const m = new Motion();
    const a = fan(1);
    const b = scene(item('trick:s0', 460, 280, { piece: 'card:0' }));
    m.sync(a, null, opts({ move }));
    m.sync(a, a, opts({ move, drag: { id: 'hand:0', dx: 160, dy: -300, down: { x: 510, y: 310 } } }));
    rest(m);
    assert.equal(m.landings.length, 1);
    m.sync(b, a, opts({ move }));
    m.tick(80);
    assert.equal(pose(m, 'card:0').up, 0);
    rest(m);
    assert.equal(pose(m, 'card:0').y, 350);
    assert.equal(m.landings.length, 1);
  }
});
