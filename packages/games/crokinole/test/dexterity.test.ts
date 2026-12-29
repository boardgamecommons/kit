import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decode, encode, simulate, type Board, type Body, type Film } from '#physics';
import { slide, TICKS } from '../src/physics.ts';

const field: Board = {
  radius: 100, pegRadius: 1, pegs: [{ x: 0, y: 0 }],
  gutter: 11000, rail: 12000, drag: 24000, gutterDrag: 160000,
};
const body = (x: number, vx: number, spin = 0): Body => ({ x, y: 0, vx, vy: 0, spin, active: true });

test('a swept hit between samples reflects off a thin peg, with opposite spin deflections', () => {
  const run = (spin: number) => simulate(field, [body(-2000, 600000, spin)]);
  const { impacts, bodies } = run(10);
  assert.deepEqual(impacts.map(h => h.kind), ['peg', 'rail']);
  assert.ok(Math.abs(impacts[0].x + 101) < 2);
  assert.ok(bodies[0].x < 0 && bodies[0].y * run(-10).bodies[0].y < 0);
  assert.ok(Math.hypot(bodies[0].x, bodies[0].y) < field.rail - 100);
  assert.ok(Math.abs(Math.hypot(impacts[1].x, impacts[1].y) - field.rail) < 2);
});

test('swept disc contact, matte gutter drag and byte-identical replay', () => {
  const inputs = [body(-2000, 600000), body(0, 0)];
  const run = () => simulate({ ...field, pegs: [] }, inputs);
  const result = run();
  assert.equal(result.impacts[0].kind, 'disc');
  assert.equal(result.impacts[0].b, 1);
  for (let i = 0; i < 25; i++) assert.equal(JSON.stringify(run()), JSON.stringify(result));
  assert.equal(inputs[0].x, -2000);
  const roll = (x: number) => simulate({ ...field, pegs: [] }, [body(x, 9000)]).bodies[0].x - x;
  assert.ok(roll(11001) < roll(5000) / 4);
});

test('a disc settling just over the lip tips in, while a supported disc and a fast crossing stay out', () => {
  const flick = (x: number, speed: number) => slide([{ x, y: 0 }], 0, 18000, speed);
  assert.equal(flick(570, 1000).fate[0], 'hole');
  assert.equal(flick(600, 1000).fate[0], 'board');
  assert.equal(flick(2000, 90000).fate[0], 'ditch');
});

test('3.5 seconds of six moving discs at 30 Hz plus 12 impacts fits in 6 KB even as base64', () => {
  const film: Film = {
    ticks: TICKS * 3.5,
    frames: Array.from({ length: 105 }, (_, n) => Array.from({ length: 6 }, (_, id) =>
      ({ id, x: n * 115 - 7000, y: 12700 - n * 205, angle: (n * 13 + id) & 255 }))),
    sounds: Array.from({ length: 12 }, (_, i) => ({ kind: 'peg', tick: i * 210, impulse: i * 4096, x: -1531, y: 3696 })),
  };
  const bytes = encode(film);
  assert.equal(bytes.length, 3 + 105 * 37 + 12 * 8);
  assert.ok(Buffer.from(bytes).toString('base64').length < 6000);
  assert.deepEqual(decode(bytes), film);
  assert.throws(() => decode(bytes.subarray(0, -1)), RangeError);
});

test('English transfers to the struck disc and reverses with the release', () => {
  const struck = (spin: number) => simulate({ ...field, pegs: [] }, [body(-1000, 18000, spin), body(0, 0)]).bodies[1];
  assert.equal(struck(0).y, 0);
  assert.ok(struck(4).y > 0 && struck(-4).y < 0);
});

test('a paced crossing falls, a fast one clears the same opening', () => {
  const shoot = (speed: number) => slide([{ x: 0, y: 12000 }], 0, 27000, speed);
  assert.equal(shoot(28000).hits[0].kind, 'hole');
  assert.equal(shoot(34000).fate[0], 'board');
  assert.ok(shoot(34000).spots[0].y < -10000);
});

test('an earlier carom moves a target out of a later shot within the same frame', () => {
  const { impacts } = simulate({ ...field, pegs: [] }, [
    body(-1200, 40000), body(0, 0),
    { ...body(0, 0), y: -400, vy: 40000 }, { ...body(0, 0), y: 600 },
  ]);
  // Disc 0 was headed for 1. Disc 2 pushes 1 into 3 and takes its place.
  assert.deepEqual(impacts.filter(h => h.kind === 'disc').map(h => [h.a, h.b]), [[2, 1], [1, 3], [0, 2]]);
  assert.equal(impacts[0].tick, impacts[2].tick);
});
