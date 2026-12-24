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

test('what the lesson says about counts and points is true', async () => {
  const views = (await lessonFrames(game, tutorial)).map((f) => f.view as unknown as View);
  assert.equal(views[0].dealer, 's1');
  assert.equal(views[2].starter![0], '4');
  assert.equal(views[3].count, 13);
  assert.deepEqual([views[4].count, views[4].scores], [17, { s0: 2, s1: 2 }]);
  assert.equal(views[5].count, 23);
  const [mine, theirs, crib] = views[6].counts;
  assert.deepEqual([mine.seat, mine.points, crib.seat], ['s0', 12, 's1']);
  assert.deepEqual(mine.steps.map((s) => s.kind), ['fifteen', 'fifteen', 'pair', 'run', 'run']);
  assert.deepEqual(views[6].scores, { s0: 2 + 3 + 12, s1: 2 + 4 + 1 + theirs.points + crib.points });
});
