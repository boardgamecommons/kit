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

test('what the lesson says about points is true', async () => {
  const frames = await lessonFrames(game, tutorial);
  const points = (i: number) => (frames[i - 1].view as { handPoints: Record<string, number> }).handPoints;
  assert.deepEqual(points(6), { s0: 0, s1: 0, s2: 0, s3: 1 });
  assert.deepEqual(points(9), { s0: 0, s1: 2, s2: 0, s3: 1 });
  assert.deepEqual(points(11), { s0: 0, s1: 2, s2: 0, s3: 15 });
});
