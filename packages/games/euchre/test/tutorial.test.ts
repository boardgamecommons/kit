import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Tutorial } from '@boardgamecommons/core';
import { holdsUp, lessonFrames } from '../../../core/test/lesson.ts';
import { loadUi } from '../../hex/test/load-model.ts';
import game, { type View } from '../src/index.ts';

const tutorial = JSON.parse(readFileSync(join(import.meta.dirname, '../tutorial.json'), 'utf8')) as Tutorial;

test('the lesson plays through, points at what is there, and fails once a move it teaches is gone', async () => {
  const { model } = await loadUi(join(import.meta.dirname, '../ui/model.ts'));
  await holdsUp(game, tutorial, model);
});

test('what the lesson says about bowers, tricks and points is true', async () => {
  const frames = await lessonFrames(game, tutorial);
  const views = frames.map((f) => f.view as unknown as View);
  const gold = (v: View) => v.taken.s0 + v.taken.s2;
  assert.deepEqual([views[1].dealer, views[1].turned, views[1].hand.length], ['s3', 'AH', 5]);
  assert.deepEqual([views[3].maker, views[3].trump, views[3].turn], ['s0', 'H', 's0']);
  assert.deepEqual(views[4].lastTrick!.cards.map((c) => c.card), ['JH', 'QH', '9H', 'AH'], 'three hearts fell, the Ace too');
  assert.deepEqual([4, 5, 6, 7].map((i) => gold(views[i])), [1, 2, 3, 4]);
  assert.equal(views[6].lastTrick!.winner, 's2', 'the partner’s Ace');
  assert.deepEqual(frames[6].legalMoves, [{ kind: 'play', card: 'JD' }], 'the left bower must follow a heart, and the King of clubs may not');
  assert.equal(views[7].lastTrick!.winner, 's0');
  assert.deepEqual([views[8].lastHand!.taken, views[8].scores], [5, { Gold: 2, Silver: 0 }]);
});
