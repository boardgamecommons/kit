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

test('the learner weighs, loads and names, and the scores are the ones the lesson says', async () => {
  const views = (await lessonFrames(game, tutorial)).map((f) => f.view as unknown as View);
  assert.deepEqual(views.map((v) => v.scores.Brass), [0, 0, 0, 3, 3, 3, 3, 3, 3, 5, 5]);
  assert.equal(views[0].mark, 'Brass:pillow');
  assert.ok(views.slice(4, 9).every((v) => v.mark === null), 'the learner doesn’t know the second word');
  assert.deepEqual(views[6].board.find((c) => c.word === 'feather')!.off, ['Brass']);
});
