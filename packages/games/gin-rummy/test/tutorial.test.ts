import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Game, Tutorial } from '@boardgamecommons/core';
import { holdsUp, lessonFrames } from '../../../core/test/lesson.ts';
import { loadUi } from '../../hex/test/load-model.ts';
import game, { type View } from '../src/index.ts';
import { group } from '../src/melds.ts';

const tutorial = JSON.parse(readFileSync(join(import.meta.dirname, '../tutorial.json'), 'utf8')) as Tutorial;
const { model } = await loadUi(join(import.meta.dirname, '../ui/model.ts'));

test('the lesson plays through, points at what is there, and fails once a move it teaches is gone', () => holdsUp(game as unknown as Game, tutorial, model));

test('what the lesson says about cards and points is true', async () => {
  const views = (await lessonFrames(game as unknown as Game, tutorial)).map((f) => f.view as unknown as View);
  assert.equal(views[0].dealer, 's1');
  assert.deepEqual(group(views[0].hand).melds, [['3S', '4S', '5S']]);
  assert.deepEqual(group(views[2].hand).melds.length, 2);
  assert.equal(views[3].pile.at(-1), '9C');
  assert.ok(views[4].hand.filter((c) => c[0] === '7').length === 3);
  const r = views[5].result!;
  assert.deepEqual([r.how, r.winner, r.points, r.hands!.s0.deadwood, r.hands!.s1.deadwood, r.laid], ['knock', 's0', 8, 4, 12, ['2S']]);
});
