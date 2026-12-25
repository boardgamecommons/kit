import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Tutorial } from '@boardgamecommons/core';
import { holdsUp, lessonFrames } from '../../../core/test/lesson.ts';
import { loadUi } from '../../hex/test/load-model.ts';
import game, { type View } from '../src/index.ts';

const tutorial = JSON.parse(readFileSync(join(import.meta.dirname, '../tutorial.json'), 'utf8')) as Tutorial;
const modelFile = join(import.meta.dirname, '../ui/model.ts');

test('the lesson plays through, points at what is there, and fails once a move it teaches is gone', { skip: !existsSync(modelFile) && 'the table is not built yet' }, async () => {
  const { model } = await loadUi(modelFile);
  await holdsUp(game, tutorial, model);
});

test('what the lesson says about the cards, the bids and the scores is true', async () => {
  const views = (await lessonFrames(game, tutorial)).map((f) => f.view as unknown as View);
  const at = (step: number) => views[step - 1];
  assert.equal(views.length, tutorial.steps.length);
  assert.deepEqual([at(1).turned, at(2).size, at(2).hand], ['4D', 1, ['AD']]);
  assert.deepEqual([at(4).scores.s0, at(4).size, at(4).dealer, at(4).barred, at(4).trump], [11, 2, 's0', 1, 'H']);
  assert.equal(at(6).lastTrick!.cards.find((p) => p.seat === 's2')!.card, '10C');
  assert.equal(at(6).lastTrick!.winner, 's2');
  assert.deepEqual([at(7).scores.s0 - at(4).scores.s0, at(7).size, at(7).trump], [10, 3, 'C']);
  assert.deepEqual(at(8).trick.map((p) => p.card), ['AH', '3H']);
  assert.equal(at(9).trick[0].card, '8S');
  assert.deepEqual([at(10).lastTrick!.winner, at(10).taken.s0, at(10).lastTrick!.cards.some((p) => p.card === 'AS')], ['s0', 1, true]);
  assert.deepEqual([at(11).lastHand!.points.s0, at(11).lastHand!.taken.s0], [11, 1]);
});
