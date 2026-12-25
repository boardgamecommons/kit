import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Tutorial } from '@boardgamecommons/core';
import { holdsUp, lessonFrames } from '../../../core/test/lesson.ts';
import { loadUi } from '../../hex/test/load-model.ts';
import bridge, { type View } from '../src/index.ts';
import { duplicate } from '../src/score.ts';
import { shapeOf } from '../src/shape.ts';
import { choose, listen, words } from '../src/system.ts';

const tutorial = JSON.parse(readFileSync(join(import.meta.dirname, '../tutorial.json'), 'utf8')) as Tutorial;

test('the lesson plays through, points at what is there, and fails once a move it teaches is gone', async () => {
  const { model } = await loadUi(join(import.meta.dirname, '../ui/model.ts'));
  await holdsUp(bridge as never, tutorial, model);
});

test('what the lesson says about points, bids, trumps and scores is true', async () => {
  const views = (await lessonFrames(bridge as never, tutorial)).map((f) => f.view as unknown as View);
  const mine = shapeOf(views[1].hand);
  assert.deepEqual([mine.hcp, mine.len[2]], [17, 5]);
  const calls = (i: number) => views[i].calls.map((c) => c.call);
  // The lesson and the bots agree on both bids, and on what the raise means.
  assert.deepEqual([choose(calls(1), mine), choose(calls(2), mine)], ['1-H', '4-H']);
  assert.equal(words(listen(calls(2)).said[4]), '10 to 12 points, 3 or more hearts');
  assert.deepEqual([views[3].declarer, views[3].dummy, views[3].trump], ['s0', 's2', 'H']);
  assert.equal(views[3].hand.filter((c) => c.endsWith('H')).length + views[3].shown!.filter((c) => c.endsWith('H')).length, 9, 'four hearts are with the others');
  assert.equal(views[8].trick.at(-1)!.card, '2S');
  assert.deepEqual([views[10].tricksDone, views[10].taken], [4 - 1 + 0, { s0: 1, s1: 0, s2: 2, s3: 0 }]);
  assert.equal(duplicate({ bid: '4-H', doubled: 1 }, views[0].vulnerable.length > 0, 10), 420);
});
