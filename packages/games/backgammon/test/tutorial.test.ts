import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Tutorial } from '@boardgamecommons/core';
import { holdsUp, lessonFrames } from '../../../core/test/lesson.ts';
import { loadUi } from '../../hex/test/load-model.ts';
import game, { type State } from '../src/index.ts';

const tutorial = JSON.parse(readFileSync(join(import.meta.dirname, '../tutorial.json'), 'utf8')) as Tutorial;
const { model } = await loadUi(join(import.meta.dirname, '../ui/model.ts'));

test('the lesson plays through, points at what is there, and fails once a move it teaches is gone', () => holdsUp(game, tutorial, model));

test('the dice fall as the lesson says, and Red loses the turn on the bar', async () => {
  const views = (await lessonFrames(game, tutorial)).map((f) => f.view as unknown as State);
  const rolled = (i: number, side: number) => views[i].dice[side].map((d) => d.value).join(' and ');
  assert.deepEqual([rolled(1, 0), rolled(2, 0), rolled(3, 1), rolled(4, 0)], ['3 and 1', '1 and 6', '6 and 5', '2 and 2']);
  assert.deepEqual(views[3].passed, [{ type: 'stuck', seat: 's1', dice: [6, 5] }]);
  assert.equal(views[3].men[1][25].length, 1);
  assert.deepEqual([4, 5, 6, 7].map((p) => views[5].men[0][p].length), [2, 2, 2, 2]);
});
