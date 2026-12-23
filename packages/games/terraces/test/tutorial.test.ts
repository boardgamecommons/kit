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

test('the scores the lesson says are true', async () => {
  const frames = await lessonFrames(game, tutorial);
  const scores = (i: number) => (frames[i - 1].view as { scores: Record<string, number> }).scores;
  assert.equal(scores(3).s0, 1);
  assert.equal(scores(5).s0 - scores(4).s0, 2);
  assert.equal(scores(7).s1 - scores(6).s1, 3);
  assert.equal(scores(9).s0 - scores(8).s0, 4);
  assert.equal(scores(11).s0 - scores(10).s0, 2);
  assert.deepEqual(scores(12), { s0: 9, s1: 6 });
});
