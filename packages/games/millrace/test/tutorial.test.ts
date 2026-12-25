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

test('the ponds, orders and sandbags are the ones the lesson says, and the table wins', async () => {
  const frames = await lessonFrames(game, tutorial);
  const views = frames.map((f) => f.view as unknown as View);
  assert.deepEqual(views[3].last!.filled, [0, 1, 2], 'one card turns all three mills');
  assert.equal(views[4].hands.s2.find((c) => c.shown)!.face, 'A3.27');
  assert.deepEqual([views[6].last!.spills[2], views[6].last!.added, views[6].last!.used], [1, 1, 1]);
  assert.deepEqual(views[9].orders.map((o, i) => o.length - views[9].done[i]), [1, 0, 1]);
  assert.equal(views[9].levels[0], 0);
  assert.deepEqual(frames.at(-1)!.outcome!.together, { won: true, level: 1, levels: 5 });
});
