// The springs are solved, not stepped, so what they promise is tested as plain numbers.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { corners, LEAN, capped } from '../src/lean.ts';
import { voicing } from '../src/pulses.ts';
import { carried, come, spring, type Spring } from '../src/spring.ts';

const OMEGA = 25;
const FPS12 = 1000 / 12;

test('from rest it closes on its place every frame and never passes it, at 12 frames a second and at 120', () => {
  for (const ms of [FPS12, 1000 / 30, 1000 / 60, 1000 / 120]) {
    const s: Spring = { x: 400, v: 0 };
    let last = s.x;
    let frames = 0;
    while (spring(s, 0, OMEGA, ms)) {
      assert.ok(s.x < last && s.x > 0, `${ms} ms: ${last} then ${s.x}`);
      last = s.x;
      assert.ok(++frames < 200, 'it comes to rest');
    }
    assert.deepEqual(s, { x: 0, v: 0 }, 'exactly there, with no speed left');
  }
});

test('one long frame is the same as many short ones, whatever speed it starts with', () => {
  for (const v of [0, 900, -900, -20_000]) {
    const [one, many]: Spring[] = [{ x: 300, v }, { x: 300, v }];
    spring(one, 40, OMEGA, FPS12, 0);
    for (let i = 0; i < 10; i++) spring(many, 40, OMEGA, FPS12 / 10, 0);
    assert.ok(Math.abs(one.x - many.x) < 1e-8 && Math.abs(one.v - many.v) < 1e-6, `${v}: ${one.x} ${many.x}`);
  }
});

test('the formula is the closed form, where adding up small steps would run away', () => {
  const [y0, v0, dt] = [400, 250, FPS12 / 1000];
  const s: Spring = { x: y0, v: v0 };
  spring(s, 0, OMEGA, FPS12, 0);
  const e = Math.exp(-OMEGA * dt);
  assert.ok(Math.abs(s.x - (y0 + (v0 + OMEGA * y0) * dt) * e) < 1e-9);
  assert.ok(Math.abs(s.v - (v0 - OMEGA * (v0 + OMEGA * y0) * dt) * e) < 1e-9);
  // Euler at this frame rate and stiffness passes the place on its second frame.
  let [x, v] = [y0, 0];
  for (let i = 0; i < 2; i++) [x, v] = [x + v * dt, v + (-OMEGA * OMEGA * x - 2 * OMEGA * v) * dt];
  assert.ok(x < 0);
});

test('a throw keeps its speed, but never enough to run past the place and come back', () => {
  for (const [gap, v] of [[300, 1e6], [-300, -1e6], [300, 500], [2, 4000]]) {
    const s: Spring = { x: -gap, v: carried(v, gap, OMEGA) };
    if (v === 500) assert.equal(s.v, 500);
    while (spring(s, 0, OMEGA, FPS12)) assert.ok(Math.sign(s.x) === -Math.sign(gap), `${gap}, ${v}: ${s.x}`);
  }
  assert.equal(carried(-1e6, 300, OMEGA), -1200, 'away from it, only a small curve');
});

test('come says how far a spring from rest has got', () => {
  const s: Spring = { x: 0, v: 0 };
  spring(s, 1, 20, 130, 0);
  assert.ok(Math.abs(s.x - come(20, 130)) < 1e-12);
  assert.deepEqual([come(20, -50), come(20, 0)], [0, 0]);
});

test('no lean passes the cap; a flat card is a flat box, and the side turned away is the smaller one', () => {
  assert.deepEqual([capped(90), capped(-90), LEAN], [18, -18, 18]);
  assert.deepEqual(corners(100, 140, 0, 0).map(Math.round), [-50, -70, 50, -70, 50, 70, -50, 70]);
  const [x0, y0, x1, y1, x2, y2, , y3] = corners(100, 140, 0, 18);
  assert.ok(y2 - y1 < y3 - y0, 'the right side is further off');
  assert.ok(-x0 > x1 && x1 === x2);
});

test('a harder landing is louder and higher, within 8% of its own pitch, on its own side of the table', () => {
  const [soft, hard] = [voicing(0, 0, 0.5), voicing(1, 1, 0.5)];
  assert.ok(hard.gain > soft.gain * 2 && hard.rate > soft.rate);
  assert.ok(soft.pan < 0 && hard.pan > 0 && voicing(1, 0.5, 0).pan === 0);
  for (const h of [-1, 0, 0.5, 1, 9]) for (const c of [0, 1]) {
    const { gain, rate } = voicing(h, 0.5, c);
    assert.ok(gain > 0 && gain <= 1 && Math.abs(rate - 1) <= 0.08 + 1e-9, `${h} ${c}: ${gain} ${rate}`);
  }
});
