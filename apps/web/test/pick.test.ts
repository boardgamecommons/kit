import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Frame } from '@boardgamecommons/core';
import { onFrame, onKeep, posted, type Picked } from '../src/pick.ts';

const frame = (seq: number, legalMoves: string[] = ['rock', 'paper']) => ({ seq, legalMoves }) as unknown as Frame;
const rock: Picked = { seq: 4, move: 'rock', lapsed: false };

test('a new frame takes the move out of play until the game keeps it', () => {
  const lapsed = onFrame(rock, frame(5));
  assert.deepEqual(posted(lapsed, frame(5)), { pending: null, lapsed: 'rock' });
  assert.deepEqual(posted(onKeep(lapsed, 5), frame(5)), { pending: 'rock' });
});

test('a keep that crosses the player changing their mind does nothing', () => {
  assert.equal(onKeep(null, 5), null, 'cancelled or confirmed first');
  const paper: Picked = { seq: 5, move: 'paper', lapsed: false };
  assert.equal(onKeep(paper, 5), paper, 'another move chosen first');
});

test('a keep for a frame that has gone by does nothing', () => {
  const later = onFrame(onFrame(rock, frame(5)), frame(6));
  assert.equal(onKeep(later, 5), later);
  assert.deepEqual(posted(onKeep(later, 6), frame(6)), { pending: 'rock' });
});

test('an undo or a move that is no longer legal drops it for good', () => {
  const undone = onFrame(onFrame(rock, frame(5)), frame(4));
  assert.equal(undone, null);
  assert.equal(onKeep(onFrame(undone, frame(5)), 5), null, 'the same number after an undo is another frame');
  assert.equal(onFrame(rock, frame(5, ['paper'])), null);
});

test('reconnecting to the same frame leaves it alone', () => {
  assert.equal(onFrame(rock, frame(4)), rock);
});
