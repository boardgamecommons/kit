// The hand is arithmetic: what it is over, how a place pulls, and what letting go means, with no browser and no clock.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Hand, onlyAims, type Grip } from '../src/hand.ts';
import { Motion } from '../src/motion.ts';
import type { Moment } from '../src/pulses.ts';
import type { Item, Scene } from '../src/scene.ts';

const item = (id: string, x: number, y: number, more: Partial<Item> = {}): Item => ({ id, kind: 'tile', x, y, w: 40, h: 40, label: id, ...more });
const scene = (...items: Item[]): Scene => ({ width: 1000, height: 1000, status: '', items });
const grip = (x: number, y: number, more: Partial<Grip> = {}): Grip => ({ x, y, fromX: x, fromY: y, touch: false, unit: 1, still: false, ...more });
function hold(s: Scene, id: string, g: Grip) {
  const hand = new Hand();
  const felt: Moment[] = [];
  hand.onMoment = (m) => felt.push(m);
  hand.lift(s.items.find((i) => i.id === id)!, g);
  let t = 0;
  const to = (x: number, y: number, ms = 400) => {
    for (const end = t + ms; t < end; ) hand.move(x, y, (t += 16)), hand.step(16, s);
  };
  const middle = () => {
    const i = hand.item!;
    return { x: i.x + i.w / 2 + hand.now()!.dx, y: i.y + i.h / 2 + hand.now()!.dy };
  };
  return { hand, felt, to, middle, let: () => hand.release(t, s) };
}

const board = scene(item('tile', 0, 900, { draggable: true, select: 'tile' }), item('a', 500, 100, { dropTarget: true, move: { to: 'a' }, moveIndex: 0 }), item('b', 540, 100, { dropTarget: true, move: { to: 'b' }, moveIndex: 1 }));

test('a place pulls the piece in, ticks once, and takes it when it is let go', () => {
  const h = hold(board, 'tile', grip(20, 920));
  h.to(530, 128);
  assert.equal(h.hand.over?.id, 'a');
  assert.ok(Math.hypot(h.middle().x - 520, h.middle().y - 120) < 3, `pulled to the middle, at ${JSON.stringify(h.middle())}`);
  h.to(538, 128);
  assert.equal(h.hand.over?.id, 'a', 'just over the border it holds on');
  h.to(555, 128);
  assert.equal(h.hand.over?.id, 'b');
  assert.deepEqual(h.felt, ['lift', 'tick', 'tick']);
  assert.equal(h.let()?.target?.id, 'b');
  assert.equal(h.hand.now(), null);
});

test('away from every place it is exactly under the pointer, and goes nowhere', () => {
  const h = hold(board, 'tile', grip(30, 925));
  h.to(300, 500);
  assert.deepEqual([Math.round(h.middle().x), Math.round(h.middle().y)], [300, 500]);
  assert.equal(h.let()?.target, null);
});

test('a small piece rides above a finger, and a large one does not leave it', () => {
  const small = hold(board, 'tile', grip(20, 920, { touch: true }));
  small.to(300, 500);
  assert.ok(small.middle().y < 500 - 34 - 20, 'clear of the fingertip');
  const large = scene(item('card', 0, 800, { w: 100, h: 140, draggable: true }));
  const l = hold(large, 'card', grip(50, 870, { touch: true }));
  l.to(300, 500);
  assert.ok(500 - l.middle().y < 70, 'still under it');
});

const cards = (legal: boolean) =>
  scene(item('card', 400, 860, { w: 80, h: 120, draggable: true, swing: true, onto: ['table'], move: { play: 1 }, moveIndex: legal ? 0 : undefined }), item('table', 0, 0, { w: 1000, h: 600, dropTarget: true, rest: { x: 460, y: 200, w: 80, h: 120, tilt: -2 } }), item('other', 0, 600, { w: 1000, h: 400, dropTarget: true }));

test('a card swings as it is carried and hangs straight again', () => {
  const h = hold(cards(true), 'card', grip(440, 880));
  h.to(700, 700, 48);
  assert.ok(Math.abs(h.hand.now()!.tilt!) > 2, `it swings, ${h.hand.now()!.tilt}`);
  h.to(700, 700, 1500);
  assert.ok(Math.abs(h.hand.now()!.tilt!) < 1, 'and settles');
});

test('a flick throws a card; letting it go slowly in the same spot does not', () => {
  const flick = hold(cards(true), 'card', grip(440, 920));
  for (let y = 920; y >= 700; y -= 20) flick.to(440, y, 16);
  assert.equal(flick.hand.over, null, 'not over the table yet');
  assert.equal(flick.let()?.target?.id, 'table');
  const slow = hold(cards(true), 'card', grip(440, 920));
  slow.to(440, 700, 500);
  assert.equal(slow.let()?.target, null);
});

test('a card the rules refuse is held, never pulled in, and says so when offered', () => {
  const h = hold(cards(false), 'card', grip(440, 920));
  h.to(500, 300);
  assert.equal(h.hand.over, null);
  const done = h.let()!;
  assert.deepEqual([done.target, done.refused], [null, true]);
  assert.deepEqual(h.felt, ['lift', 'refuse']);
});

test('with motion off the piece follows and nothing swings', () => {
  const h = hold(cards(true), 'card', grip(440, 880, { still: true }));
  h.to(700, 700, 16);
  assert.equal(h.hand.now()!.tilt, 0);
});

test('a piece that is gone from the table, or no longer yours to move, leaves the hand', () => {
  const h = hold(board, 'tile', grip(20, 920));
  assert.equal(h.hand.sync(scene(item('tile', 0, 900))), false);
  assert.equal(h.hand.item, null);
  assert.equal(h.let(), null);
});

test('a stone put down is the same stone under its new name, and the next one is simply on the heap', () => {
  const m = new Motion();
  const sync = (s: Scene, prev: Scene | null, drag: ReturnType<Hand['now']>) => m.sync(s, prev, { move: true, drag, hover: null, height: () => 1 });
  const heap = item('supply', 0, 900, { draggable: true });
  const before = scene(heap, item('cell', 500, 100, { kind: 'cell', dropTarget: true }));
  const h = hold(before, 'supply', grip(20, 920));
  sync(before, null, null);
  h.to(520, 120);
  sync(before, before, h.hand.now());
  h.hand.lay(heap, h.let()!.target!);
  sync(before, before, h.hand.now());
  sync(scene(heap, before.items[1], item('stone:5', 500, 100)), before, h.hand.now());
  const at = (id: string) => m.poses().find((p) => p.id === id)!;
  assert.ok(at('stone:5').y < 200, 'it did not travel from anywhere else');
  assert.equal(at('stone:5').alpha, 1);
  assert.deepEqual([at('supply').y, at('supply').alpha], [920, 1]);
});

test('a piece brought from elsewhere to an empty space only aims; one that lies there, or comes from a bag, is carried', () => {
  const space = item('space', 500, 500, { dropTarget: true, brings: 'heap' });
  assert.equal(onlyAims(item('heap', 0, 900, { draggable: true }), space), true);
  assert.equal(onlyAims(item('heap', 0, 900, { draggable: true })), false, 'taken from the heap itself');
  assert.equal(onlyAims(item('man', 500, 500, { draggable: true }), space), false, 'the man on a square that also takes men');
  assert.equal(onlyAims(item('next', 0, 0), item('bag', 0, 0, { brings: 'next' })), false);
});
