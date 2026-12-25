import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Tutorial } from '@boardgamecommons/core';
import { holdsUp, lessonFrames } from '../../../core/test/lesson.ts';
import { loadUi } from '../../hex/test/load-model.ts';
import game, { type View } from '../src/index.ts';
import { bidValue } from '../src/score.ts';

const tutorial = JSON.parse(readFileSync(join(import.meta.dirname, '../tutorial.json'), 'utf8')) as Tutorial;

test('the lesson plays through, points at what is there, and fails once a move it teaches is gone', async () => {
  const { model } = await loadUi(join(import.meta.dirname, '../ui/model.ts'));
  await holdsUp(game, tutorial, model);
});

test('what the lesson says about bowers, tricks and points is true', async () => {
  const views = (await lessonFrames(game, tutorial)).map((f) => f.view as unknown as View);
  const trick = (i: number) => views[i].lastTrick!;
  assert.equal(views[0].hand.length, 10);
  assert.equal(views[2].hand.filter((c) => /H$|^JD$|^X$/.test(c)).length, 5, 'all three and two more hearts');
  assert.deepEqual([views[3].phase, views[3].picked.length, views[4].hand.filter((c) => /[SD]$/.test(c))], ['lay', 3, ['JD']]);
  assert.equal(trick(5).cards.filter((c) => c.card.endsWith('H')).length, 3, 'three hearts fell');
  assert.ok(trick(7).winner === 's0' && trick(7).cards.some((c) => c.card === 'AH'), 'the left bower beat the Ace');
  // Every heart has been seen or is in this hand.
  const seen = [...[5, 6, 7].flatMap((i) => trick(i).cards.map((c) => c.card)), ...views[7].hand];
  assert.equal(seen.filter((c) => c.endsWith('H')).length, 11);
  assert.deepEqual([5, 6, 7, 8, 9, 10].map((i) => views[i].taken.s0 + views[i].taken.s2), [1, 2, 3, 4, 4, 5]);
  assert.deepEqual([trick(9).winner, trick(9).cards.find((c) => c.seat === 's3')!.card, views[9].led], ['s3', 'KC', 'S']);
  // What is left: the 9 of hearts, and clubs above every club still out.
  assert.deepEqual([...views[10].hand].sort(), ['6C', '7C', '9H', 'JC']);
  const gone = [...[8, 9].flatMap((i) => trick(i).cards.map((c) => c.card)), ...views[10].hand];
  assert.deepEqual(['5C', '6C', '7C', '8C', '9C', '10C', 'JC', 'QC', 'KC', 'AC'].filter((c) => !gone.includes(c)), ['9C'], 'the Jack takes the last club that could beat the rest');
  assert.equal(bidValue('7-H'), 200);
});
