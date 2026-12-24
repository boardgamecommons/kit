// Crokinole's rules, on boards laid out by hand, and the discs that slide on them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRng, type Game, type Rng } from '@boardgamecommons/core';
import rules, { facing, free, isFlick, pointsOf, REACH, resolve, SHOTS, startSpot, turnOf, worth, type Disc, type State } from '../src/index.ts';
import { DISC, isqrt, PEGS, rotate, slide, turn } from '../src/physics.ts';

const game = rules as unknown as Game<any, any, any>;
/** A finger that never wobbles: both halves of every slip come out in the middle. */
const steady = (): Rng => ({ next: () => 0.5, int: (n: number) => (n - 1) / 2, shuffle: (l) => [...l] });
const start = (seats = 2, options = {}): State => game.setup({ seats: Array.from({ length: seats }, (_, i) => `s${i}`), rng: createRng('c'), options });
const flick = (from: number, angle: number, power: number) => ({ kind: 'flick', from, angle, power });
const go = (s: State, move: object, seat = turnOf(s)) => game.applyMove(s, seat, move, steady()) as any;
const disc = (x: number, y: number, side: number, id = `d${x},${y}`): Disc => ({ x, y, side, id });
const lay = (discs: Disc[], more: Partial<State> = {}): State => ({ ...start(), discs, taken: 2, ...more });

test('sines, cosines and square roots are as good as the real ones', () => {
  for (let a = -36000; a <= 36000; a += 7) {
    const { sin, cos } = turn(a);
    assert.ok(Math.abs(sin / 2 ** 24 - Math.sin((a * Math.PI) / 18000)) < 1e-5 && Math.abs(cos / 2 ** 24 - Math.cos((a * Math.PI) / 18000)) < 1e-5, `at ${a}`);
  }
  for (const r of [0, 1, 2, 94906264, 94906265]) assert.deepEqual([isqrt(r * r), r && isqrt(r * r - 1)], [r, r && r - 1]);
});

test('nothing passes through a disc or a peg, no discs end inside each other, and a hit takes nothing from nowhere', () => {
  const rng = createRng('slide');
  for (let i = 0; i < 3000; i++) {
    const at: { x: number; y: number }[] = [];
    while (at.length < 10) {
      const p = { x: rng.int(20001) - 10000, y: rng.int(20001) - 10000 };
      if (at.every((q) => Math.hypot(p.x - q.x, p.y - q.y) >= 2 * DISC) && PEGS.every((q) => Math.hypot(p.x - q.x, p.y - q.y) >= DISC + 188) && Math.hypot(p.x, p.y) < 12000) at.push(p);
    }
    const speed = 10_000 + rng.int(100_000);
    const { spots, fate, ticks } = slide(at, 0, rng.int(36000), speed);
    assert.ok(ticks <= (speed / 24_000) * 960 + 64, 'it stops no later than one disc alone would');
    const left = spots.filter((_, k) => fate[k] === 'board');
    left.forEach((p, a) => {
      for (const q of left.slice(a + 1)) assert.ok(Math.hypot(p.x - q.x, p.y - q.y) > 2 * DISC - 25, `flick ${i}: two discs lie in each other`);
      for (const q of PEGS) assert.ok(Math.hypot(p.x - q.x, p.y - q.y) > DISC + 188 - 25, `flick ${i}: a disc lies in a peg`);
    });
  }
});

test('a disc hit full on sends the other the same way and nearly stops', () => {
  const { spots, hits } = slide([{ x: 0, y: 10000 }, { x: 3000, y: 10000 }], 0, 0, 14_000);
  assert.equal(hits.length, 1);
  assert.ok(Math.abs(spots[0].y - 10000) <= 2 && Math.abs(spots[1].y - 10000) <= 2);
  assert.ok(spots[0].x < 1850 && spots[1].x > 3800, JSON.stringify(spots));
});

test('the rings score 15, 10 and 5, and a disc on a line counts for the ring outside it', () => {
  assert.deepEqual([0, 3375, 3376, 7375, 7376, 11375, 11376].map((x) => worth({ x, y: 0 })), [15, 15, 10, 10, 5, 5, 0]);
});

test('a soft straight flick drops in the hole for 20, a hard one goes over it, and both rings and hole count', () => {
  const s = start();
  const twenty = go(s, flick(0, 0, 18));
  assert.deepEqual([twenty.state.twenties.map((t: string[]) => t.length), twenty.state.discs.length, twenty.events[0].twenties, twenty.events[0].gained], [[1, 0], 0, 1, [20, 0]]);
  const over = go(s, flick(0, 0, 70));
  assert.deepEqual([over.state.twenties.map((t: string[]) => t.length), over.state.discs.length, over.events[0].fouled], [[0, 0], 0, true]);
  assert.deepEqual(pointsOf({ twenties: [['a'], []], discs: [disc(5000, 0, 0), disc(9000, 0, 1)] }), [30, 5]);
});

test('with no rival disc on the board, a flick must reach the fifteen line', () => {
  const s = start();
  const short = go(s, flick(0, 0, 3));
  assert.deepEqual([short.events[0].fouled, short.state.discs], [true, []]);
  // Touching the line from outside is enough.
  const edge = Array.from({ length: 30 }, (_, i) => go(s, flick(0, 0, i + 1))).find((r) => r.state.discs[0]);
  const { x, y } = edge.state.discs[0];
  assert.ok(Math.hypot(x, y) <= 4000 + DISC && Math.hypot(x, y) > 3000);
  // A disc of your own that is struck and reaches it will do as well.
  const own = lay([disc(0, 7000, 0)]);
  const nudge = go(own, flick(0, 0, 10));
  assert.equal(nudge.events[0].fouled, false);
  assert.ok(nudge.state.discs.length === 2 && nudge.state.discs.every((d: Disc) => Math.hypot(d.x, d.y) < 12000));
});

test('with a rival disc on the board, a disc of yours must hit one, or it and every disc of yours it struck come off', () => {
  const rival = disc(-9000, 0, 1);
  const missed = go(lay([rival]), flick(0, 0, 18));
  assert.deepEqual([missed.events[0].fouled, missed.state.discs, missed.state.twenties], [true, [rival], [[], []]], 'even a twenty is taken back');
  const struck = go(lay([rival, disc(0, 7000, 0), disc(3000, 3000, 0)]), flick(0, 0, 10));
  assert.deepEqual([struck.events[0].fouled, struck.state.discs.map((d: Disc) => d.id)], [true, ['d-9000,0', 'd3000,3000']]);
  // By way of your own disc counts.
  const through = go(lay([disc(0, 8000, 0), disc(0, 6000, 1)]), flick(0, 0, 25));
  assert.deepEqual([through.events[0].fouled, through.events[0].hit], [false, true]);
});

test('a rival disc knocked into the hole is a 20 for them, and one in the ditch or on the outer line is gone', () => {
  const at = resolve([disc(0, 5000, 1)], { seat: 's0', side: 0, id: 'n', from: 0, angle: 0, speed: 27_000 }, 0);
  assert.deepEqual([at.sunk.map((d) => d.side), at.fouled], [[1], false]);
  const off = go(lay([disc(0, 5000, 1)]), flick(0, 0, 90));
  assert.equal(off.state.discs.some((d: Disc) => d.side === 1), false);
  assert.equal(off.events[0].cleared, 1);
});

test('24 flicks make a round, the better score takes 2 points, a level one gives 1 each, and the start passes on', () => {
  let s = start(2, { rounds: 2 });
  for (let i = 0; i < SHOTS; i++) {
    assert.equal(turnOf(s), `s${i % 2}`);
    s = go(s, i % 2 ? flick(0, 0, 90) : flick(0, 0, 18)).state;
  }
  assert.deepEqual([s.match, s.done, s.taken, s.twenties, s.ditch, turnOf(s)], [[2, 0], [{ points: [240, 0], twenties: [12, 0] }], 0, [[], []], [], 's1']);
  let res: any;
  for (let i = 0; i < SHOTS; i++) s = (res = go(s, flick(0, 0, 18))).state;
  assert.deepEqual(res.events[1], { type: 'round', round: 2, points: [240, 240], twenties: [12, 12], match: [3, 1] });
  assert.deepEqual(game.outcome(s), { winners: ['s0'], scores: { s0: 3, s1: 1 } });
  assert.deepEqual([game.activeSeats(s), game.getLegalMoves(s, 's0')], [[], []]);
});

test('every disc of a round is somewhere: on the board, set aside as a twenty, or in the ditch without lying on another', () => {
  let s = start(4, { rounds: 1 });
  const rng = createRng('ditch');
  while (s.taken < SHOTS - 1) {
    const move = game.computeBotMove(s, turnOf(s), rng, 'easy');
    s = (game.applyMove(s, turnOf(s), move, rng) as any).state;
    const ids = [...s.discs.map((d) => d.id), ...s.twenties.flat(), ...s.ditch.map((d) => d.id)];
    assert.deepEqual(ids.sort(), Array.from({ length: s.taken }, (_, i) => `disc:${i}`).sort());
    for (const [i, a] of s.ditch.entries()) for (const b of s.ditch.slice(i + 1)) assert.ok(Math.hypot(a.x - b.x, a.y - b.y) >= 2 * DISC, `${a.id} and ${b.id}`);
  }
  assert.ok(s.ditch.length > 8);
});

test('two sit opposite, three have a colour each, and four play in pairs across the board', () => {
  assert.deepEqual(start(2).seats.map((seat) => facing(start(2), seat)), [0, 18000]);
  assert.deepEqual([start(3).match.length, start(4).match.length], [3, 2]);
  const four = start(4);
  assert.deepEqual(game.teams!(four), { s0: 'Dark', s1: 'Light', s2: 'Dark', s3: 'Light' });
  assert.deepEqual(game.outcome({ ...four, done: Array(4).fill({ points: [0, 0], twenties: [0, 0] }), match: [5, 3] }), { winners: ['s0', 's2'], scores: { s0: 5, s1: 3, s2: 5, s3: 3 }, teamScores: { Dark: 5, Light: 3 } });
  for (const n of [2, 3, 4]) for (const seat of start(n).seats) assert.deepEqual(startSpot(0, facing(start(n), seat)), rotate({ x: 0, y: 12000 }, facing(start(n), seat)));
});

test('only a whole flick with nothing extra is taken, from a free place on your own line', () => {
  const s = start();
  const view = game.projectView(s, 's0');
  const takes = (m: object, seat = 's0') => game.allowsMove!(view, seat, m as any);
  assert.ok(takes(flick(-REACH, 8500, 100)));
  assert.equal(takes(flick(0, 0, 18), 's1'), false);
  for (const m of [flick(REACH + 1, 0, 9), flick(0, 8501, 9), flick(0, 0, 0), flick(0, 0, 101), flick(0.5, 0, 9), { ...flick(0, 0, 9), extra: 1 }, { kind: 'flick', from: 0, angle: 0 }, { kind: 'pass' }, [], null, 'flick'] as any[]) assert.equal(takes(m), false, JSON.stringify(m));
  const blocked = lay([disc(0, 11300, 1)]);
  assert.equal(free(blocked.discs, 0, 0), false);
  assert.equal(game.allowsMove!(blocked, 's0', flick(0, 0, 9)), false);
  assert.equal(go(blocked, flick(0, 0, 9)).error, 'There is a disc in the way there.');
  assert.equal(go(s, { kind: 'pass' }).error, 'You can only pass when there is no room to put a disc down.');
  assert.ok(game.getLegalMoves(s, 's0').every(isFlick));
});

test('a finger wobbles as much for everybody, more for a hard flick, and the same seed wobbles the same way', () => {
  const s = start();
  const angles = (power: number) => Array.from({ length: 400 }, (_, i) => (game.applyMove(s, 's0', flick(0, 0, power), createRng(`w${i}`)) as any).state.last.shot.angle as number);
  const [soft, hard] = [angles(20), angles(100)];
  assert.deepEqual(soft, angles(20));
  assert.ok(Math.max(...soft.map(Math.abs)) <= 290 && Math.max(...hard.map(Math.abs)) <= 450 && Math.max(...hard.map(Math.abs)) > 300);
  assert.ok(Math.abs(soft.reduce((a, b) => a + b, 0) / 400) < 25, 'no pull to one side');
});
