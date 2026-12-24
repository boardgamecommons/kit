// A phone's movement, as numbers: what counts as shaking the table, and what is only a pocket or a walk.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ShakeReader } from '../src/gestures.ts';

/** Moves along x, `hard` m/s² each way, `hz` times a second, for two seconds with gravity on z. */
const swing = (hard: number, hz: number) => {
  const r = new ShakeReader();
  const out: number[] = [];
  for (let t = 0; t < 2000; t += 16) {
    const power = r.read({ x: Math.sin((t / 1000) * hz * 2 * Math.PI) * hard, y: 0, z: 9.8 }, t);
    if (power !== null) out.push(power);
  }
  return out;
};

test('shaking a phone shakes the table, harder for a harder shake', () => {
  const [soft, hard] = [swing(14, 4), swing(30, 4)];
  assert.ok(soft.length > 0 && hard.length > 0);
  assert.ok(soft[0] >= 0.35 && hard[0] > soft[0] && hard[0] <= 1);
});

test('walking, turning it over, one bump and a phone with no sensor do not', () => {
  assert.deepEqual(swing(4, 2), []);
  const r = new ShakeReader();
  const heard = [];
  for (let t = 0; t < 2000; t += 16) heard.push(r.read({ x: 9.8 * Math.sin(t / 640), y: 0, z: 9.8 * Math.cos(t / 640) }, t));
  heard.push(r.read({ x: 40, y: 0, z: 9.8 }, 2016), r.read({ x: 0, y: 0, z: 9.8 }, 2032), r.read({ x: null, y: null, z: null }, 2048), r.read(null, 2064));
  assert.deepEqual(heard.filter((p) => p !== null), []);
});
