import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Tutorial } from '@boardgamecommons/core';
import { holdsUp, lessonFrames } from '../../../core/test/lesson.ts';
import { loadUi } from '../../hex/test/load-model.ts';
import game, { type View } from '../src/index.ts';

const tutorial = JSON.parse(readFileSync(join(import.meta.dirname, '../tutorial.json'), 'utf8')) as Tutorial;
const { model } = await loadUi(join(import.meta.dirname, '../ui/model.ts'));

test('the lesson plays through, points at what is there, and fails once a move it teaches is gone', () => holdsUp(game, tutorial, model));

test('what the lesson says about tricks is true', async () => {
  const views = (await lessonFrames(game, tutorial)).map((f) => f.view as unknown as View);
  assert.deepEqual([views[2].bids.s0, views[2].bids.s2], [4, 3]);
  assert.equal(views[4].lastTrick!.winner, 's0');
  assert.equal(views[5].taken.s2, 1, 'the partner’s Ace');
  assert.equal(views[6].broken, true);
  assert.equal(views[7].taken.s0, 3);
  assert.deepEqual([views[8].taken.s0, views[8].bids.s2! - views[8].taken.s2], [4, 2]);
});
