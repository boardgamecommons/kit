import { test } from 'node:test';
import assert from 'node:assert/strict';
import { strengthOf, swipe } from '../ui/gesture.ts';

const point = (timeStamp: number, clientX: number, clientY: number) => ({ timeStamp, clientX, clientY });

test('the same board-relative speed and direction survive sampling rate, scale and duplicate lifts', () => {
  for (const hz of [30, 60, 120]) for (const diameter of [360, 640]) for (const slope of [-0.02, 0.02]) {
    const sample = swipe(point(0, 0, 0), diameter);
    for (let i = 1; i <= hz / 5; i++) {
      const d = diameter * i / hz * 1.2;
      const p = point(i * 1000 / hz, d * slope, -d);
      sample(p);
      sample(p);
    }
    const d = diameter * 0.24;
    const shot = sample(point(212, d * slope, -d));
    assert.equal(shot?.power, 16);
    assert.ok(Math.abs(shot.x / -shot.y - slope) < 1e-6);
  }
});

test('only the release determines power, with no centre correction or random error', () => {
  const finish = (last: number) => {
    const sample = swipe(point(0, 0, 0), 400);
    for (let i = 0; i <= 4; i++) sample(point(100 + i * 15, i, -100 + (4 - i) * last));
    return sample(point(162, 4, -100));
  };
  assert.deepEqual(finish(9), finish(9));
  assert.ok(finish(6)!.power < finish(16)!.power);
  assert.equal(finish(40)!.power, 100);
});

test('a twitch, stale release, slow drift, single jump or reversal cannot shoot', () => {
  const sample = swipe(point(0, 0, 0), 400);
  assert.equal(sample(point(10, 0, -6)), undefined);
  assert.equal(sample(point(20, 0, -12)), undefined);
  assert.ok(sample(point(40, 0, -60)));
  assert.equal(sample(point(95, 0, -60)), undefined);
  assert.equal(sample(point(160, 0, -61)), undefined);
  assert.equal(sample(point(168, 0, -63)), undefined);
  assert.equal(sample(point(176, 0, -65)), undefined);
  assert.equal(sample(point(200, 0, -68)), undefined);
  assert.equal(sample(point(220, 0, -69)), undefined);
  assert.equal(sample(point(240, 0, -70)), undefined);
  assert.equal(sample(point(260, 0, -40)), undefined);
});

test('a short pull still has a dead zone and distinct low powers without a preset shot', () => {
  const powers = Array.from({ length: 73 }, (_, px) => strengthOf(px, 72));
  assert.equal(powers[15], 0);
  assert.equal(powers[72], 100);
  assert.deepEqual(powers.slice(32, 37), [14, 15, 16, 17, 18]);
  for (let i = 1; i < powers.length; i++) assert.ok(powers[i] >= powers[i - 1]);
});
