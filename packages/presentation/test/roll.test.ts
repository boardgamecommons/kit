// A die on the table is only ever the one the rules rolled: the tumble is arithmetic, so it is tested without a browser.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Motion, type SyncOptions } from '../src/motion.ts';
import { anyRolled, rollOf } from '../src/roll.ts';
import type { Item, Scene } from '../src/scene.ts';

const die = (face: number, rolled: number, more: Partial<Item> = {}): Item => ({ id: 'd', kind: 'die', x: 0, y: 0, w: 40, h: 40, label: `${face}`, face, rolled, ...more });
const scene = (...items: Item[]): Scene => ({ width: 100, height: 100, status: '', items });
const opts: SyncOptions = { move: true, drag: null, hover: null, height: () => 3 };
const faces = [1, 2, 3, 4, 5, 6];

test('from any side to any side a cube turns over its edges, and ends on what was rolled', () => {
  for (const was of [0, ...faces]) for (const to of faces) for (let n = 1; n < 9; n++) {
    const { sides } = rollOf(die(to, n), was);
    assert.equal(sides.at(-1), to);
    if (was) assert.equal(sides[0], was, 'it starts as it lay');
    for (let i = 1; i < sides.length; i++) assert.ok(sides[i] !== sides[i - 1] && sides[i] + sides[i - 1] !== 7, `${sides} jumps to a side that is not next to the last`);
  }
});

test('a die with other sides ends on what was rolled and shows only sides it has', () => {
  for (const n of [2, 3, 4, 8, 20]) for (let to = 1; to <= n; to++) for (let r = 1; r < 9; r++) {
    const { sides } = rollOf(die(to, r, { faces: n }), 1);
    assert.equal(sides.at(-1), to);
    assert.ok(sides.every((s) => s >= 1 && s <= n), `${sides} of ${n}`);
  }
});

test('a rolled die tumbles, then rests on its side in its place; the same side twice still rolls', () => {
  const m = new Motion();
  const a = scene(die(3, 1));
  const b = scene(die(3, 2));
  m.sync(a, null, opts);
  assert.ok(!m.busy, 'a die already on the table when the page opens just lies there');
  m.sync(b, a, opts);
  const seen = new Set<number>();
  let high = 0;
  for (let i = 0; i < 200 && m.busy; i++) {
    m.tick(16);
    for (const p of m.poses()) seen.add(p.item.face!), (high = Math.max(high, p.up));
  }
  assert.ok(!m.busy, 'it comes to rest');
  assert.ok(seen.size >= 4 && high > 20, `showed ${[...seen]}, rose ${high}`);
  const [rest, ...more] = m.poses();
  assert.equal(more.length, 0);
  assert.deepEqual([rest.id, rest.item.face, rest.x, rest.y, rest.tilt, rest.up, rest.turn], ['d', 3, 20, 20, 0, 0, 1]);
});

test('nothing tumbles when only its place changes, and with motion off the result is there at once', () => {
  const m = new Motion();
  const a = scene(die(3, 1));
  const moved = scene(die(3, 1, { x: 50 }));
  m.sync(a, null, opts);
  m.sync(moved, a, opts);
  m.tick(100);
  assert.equal(m.poses().length, 1);
  assert.equal(m.poses()[0].item.face, 3);
  const b = scene(die(5, 2, { x: 50 }));
  m.sync(b, moved, opts);
  m.tick(100);
  m.sync(b, b, { ...opts, move: false });
  assert.ok(!m.busy);
  assert.deepEqual(m.poses().map((p) => [p.id, p.item.face, p.up]), [['d', 5, 0]]);
});

test('the table hears a roll once, and not a die that only moved', () => {
  assert.ok(anyRolled(scene(die(3, 1)), scene(die(3, 2))));
  assert.ok(anyRolled(scene(), scene(die(3, 1))));
  assert.ok(!anyRolled(scene(die(3, 1)), scene(die(3, 1, { x: 50 }))));
  assert.ok(!anyRolled(scene(), scene(die(0, 0))));
});

test('a shake while a die tumbles, or as it comes to rest, changes neither the side rolled nor where it lies', () => {
  for (const [face, wait] of [[3, 100], [5, 400], [6, 700]]) {
    const m = new Motion();
    const a = scene(die(1, 1));
    m.sync(a, null, opts);
    m.sync(scene(die(face, 2)), a, opts);
    for (let ms = 0; ms < wait; ms += 16) m.tick(16);
    m.shake({ seed: 7, power: 1 });
    for (let i = 0; i < 300 && m.busy; i++) m.tick(16);
    const [rest, ...more] = m.poses();
    assert.equal(more.length, 0);
    assert.deepEqual([rest.item.face, rest.x, rest.y, rest.tilt, rest.up], [face, 20, 20, 0, 0]);
  }
});
