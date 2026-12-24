// Moves that take a while to watch: they wait their turn, none is cut short, and a piece on a track is where the track says.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ToGame } from '@boardgamecommons/core';
import { Motion, type SyncOptions } from '../src/motion.ts';
import { along, type Item, type Scene, type Track } from '../src/scene.ts';
import { Showing, type ShownStep } from '../src/shown.ts';

const at = (seq: number, more: object = {}) => ({ t: 'frame', frame: { seq }, pending: null, ...more }) as unknown as ToGame;
const steps = (): ShownStep[] => [{ name: 'slide', ms: 900 }, { name: 'still', ms: 200 }];
const now = (s: Showing) => [s.now.msg.frame.seq, s.now.step, s.ms];

test('a move is shown a step at a time, and one that comes meanwhile waits for it', () => {
  const s = new Showing(at(4));
  assert.deepEqual(now(s), [4, null, null], 'a table is joined as it stands');
  s.add(at(5), false, steps);
  s.add(at(6), false, steps);
  const seen = [now(s)];
  while (s.ms !== null) {
    s.next();
    seen.push(now(s));
  }
  assert.deepEqual(seen, [[5, 'slide', 900], [5, 'still', 200], [5, null, 0], [6, 'slide', 900], [6, 'still', 200], [6, null, null]]);
});

test('with motion off, after a gap or on an undo, the newest table is there at once', () => {
  for (const [seq, still] of [[5, true], [9, false], [3, false]] as const) {
    const s = new Showing(at(4));
    s.add(at(seq), still, steps);
    assert.deepEqual(now(s), [seq, null, null], `seq ${seq}`);
  }
  const s = new Showing(at(4));
  s.add(at(5), false, steps);
  s.add(at(6), true, steps);
  assert.deepEqual(now(s), [6, null, null], 'a page put away does not go on where it was');
});

test('word of the same move changes the message and not the step', () => {
  const s = new Showing(at(4));
  s.add(at(5), false, steps);
  s.add(at(5, { pending: 'x' }), false, steps);
  assert.deepEqual(now(s), [5, 'slide', 900]);
  while (s.ms !== null) s.next();
  assert.equal(s.now.msg.pending, 'x');
});

const track: Track = { key: 'a', at: [[0, 5, 5], [100, 25, 5], [300, 25, 45]] };
test('a track is followed by the clock, from its start to its end', () => {
  assert.deepEqual([0, 50, 100, 200, 300, 999].map((ms) => along(track, ms)), [{ x: 5, y: 5 }, { x: 15, y: 5 }, { x: 25, y: 5 }, { x: 25, y: 25 }, { x: 25, y: 45 }, { x: 25, y: 45 }]);
});

test('a piece follows its track once, and is left where the item is', () => {
  const item = (more: Partial<Item>): Item => ({ id: 'd', kind: 'disc', x: 0, y: 0, w: 10, h: 10, label: 'd', ...more });
  const scene = (i: Item): Scene => ({ width: 100, height: 100, status: '', items: [i] });
  const opts: SyncOptions = { move: true, drag: null, hover: null, height: () => 1 };
  const m = new Motion();
  const [before, after] = [scene(item({})), scene(item({ x: 20, y: 40, track }))];
  const pose = () => { const { x, y, up } = m.poses()[0]; return [x, y, up]; };
  m.sync(before, null, opts);
  m.sync(after, before, opts);
  assert.deepEqual(pose(), [5, 5, 0]);
  m.tick(50);
  assert.deepEqual(pose(), [15, 5, 0], 'flat on the table');
  m.tick(150);
  assert.deepEqual(pose(), [25, 25, 0]);
  for (let i = 0; i < 50 && m.busy; i++) m.tick(16);
  assert.ok(!m.busy);
  assert.deepEqual(pose(), [25, 45, 0]);
  const again = scene(item({ x: 20, y: 40, track, label: 'changed' }));
  m.sync(again, after, opts);
  m.tick(16);
  assert.deepEqual(pose(), [25, 45, 0], 'drawn again, it does not slide again');
});
