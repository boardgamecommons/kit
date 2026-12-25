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

test('the lesson ends in mate, given by the learner with a second cannon', async () => {
  const frames = await lessonFrames(game, tutorial);
  const mate = frames.at(-4)!;
  assert.deepEqual((mate.view as { end: unknown }).end, { how: 'checkmate', winner: 's0' });
  assert.equal(mate.log.at(-1)!.seat, 's0');
  assert.equal(frames.at(-5)!.outcome, null);
});
