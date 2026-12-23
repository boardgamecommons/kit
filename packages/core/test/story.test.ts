import { test } from 'node:test';
import assert from 'node:assert/strict';
import { plainNames, storyFrame, weightiest, withNames, type Frame } from '../src/index.ts';

const frame: Frame = {
  seq: 2, version: 'g@1', seat: null, seats: ['s0', 's1', 's2'], bots: ['s1'], seatNames: { s0: 'Priya', s2: 'Tom' }, activeSeats: ['s0'], timedOutSeats: ['s2'],
  view: { board: 1 }, legalMoves: ['x'], canUndo: true, outcome: { winners: ['s0'] }, turnDeadlineMs: 5, serverNowMs: 4,
  log: [{ seq: 1, seat: 's0', events: [{ type: 'draw', card: 'QS', visibleTo: ['s0'] }, { type: 'drew' }] }],
};

test('a story frame keeps no private event, no real name and nothing but the finished board', () => {
  const f = storyFrame(frame)!;
  assert.deepEqual(f, {
    seq: 2, version: 'g@1', seat: null, seats: ['s0', 's1', 's2'], bots: ['s1'], seatNames: { s0: 'Player 1', s1: 'Bot 1', s2: 'Player 3' }, activeSeats: [],
    view: { board: 1 }, legalMoves: [], log: [{ seq: 1, seat: 's0', events: [{ type: 'drew' }] }], canUndo: false, outcome: { winners: ['s0'] },
  });
  assert.doesNotMatch(JSON.stringify(f), /Priya|Tom|QS/);
  assert.equal(storyFrame(frame, { s0: 'Priya' })!.seatNames!.s0, 'Priya', 'names only when they are handed over');
});

test("a player's own frame and an unfinished game have no story", () => {
  assert.equal(storyFrame({ ...frame, seat: 's0' }), null);
  assert.equal(storyFrame({ ...frame, outcome: null }), null);
});

test('names go in where seats are written, and other braces stay', () => {
  assert.equal(withNames('{s0} beat {s1} {x} {s9}', plainNames(frame)), 'Player 1 beat Bot 1 {x} {s9}');
});

test('weightiest keeps the heaviest in the order they were played, and drops what weighs nothing', () => {
  const m = [{ seq: 1, weight: 5 }, { seq: 2, weight: 0 }, { seq: 3, weight: 9 }, { seq: 4, weight: 5 }, { seq: 5, weight: 5 }];
  assert.deepEqual(weightiest(m).map((x) => x.seq), [3, 4, 5]);
  assert.deepEqual(weightiest([{ seq: 1, weight: 0 }]), []);
});
