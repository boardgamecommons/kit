import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Tutorial } from '@boardgamecommons/core';
import { holdsUp, lessonFrames } from '../../../core/test/lesson.ts';
import { loadUi } from '../../hex/test/load-model.ts';
import game from '../src/index.ts';

const tutorial = JSON.parse(readFileSync(join(import.meta.dirname, '../tutorial.json'), 'utf8')) as Tutorial;
const { model } = await loadUi(join(import.meta.dirname, '../ui/model.ts'));

test('the lesson plays through, points at what is there, and fails once a move it teaches is gone', () => holdsUp(game, tutorial, model));

test('the learner wins, as the lesson says', async () => {
  const frames = await lessonFrames(game, tutorial);
  assert.deepEqual(frames.at(-1)!.outcome?.winners, [tutorial.you]);
});
