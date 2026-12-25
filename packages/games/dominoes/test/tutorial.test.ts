import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Tutorial } from '@boardgamecommons/core';
import { dominoes } from '@boardgamecommons/tabletop';
import { holdsUp, lessonFrames } from '../../../core/test/lesson.ts';
import { loadUi } from '../../hex/test/load-model.ts';
import game, { type View } from '../src/index.ts';

const tutorial = JSON.parse(readFileSync(join(import.meta.dirname, '../tutorial.json'), 'utf8')) as Tutorial;

test('the lesson plays through, points at what is there, and fails once a move it teaches is gone', async () => {
  const { model } = await loadUi(join(import.meta.dirname, '../ui/model.ts'));
  await holdsUp(game as never, tutorial, model);
});

test('what the lesson says about ends, draws and points is true', async () => {
  const frames = await lessonFrames(game as never, tutorial);
  const views = frames.map((f) => f.view as unknown as View);
  const ends = (i: number) => Object.values(dominoes.ends(views[i].line)!);
  assert.deepEqual([views[1].must, views[1].hand.length], ['6-6', 5]);
  assert.deepEqual([ends(2), frames[2].legalMoves], [[1, 5], [{ kind: 'draw' }]]);
  assert.ok(views[3].hand.includes('5-2'));
  assert.deepEqual([ends(4), views[4].line.tiles.at(-1)!.tile], [[2, 2], '2-2']);
  assert.deepEqual(frames[5].legalMoves, [{ kind: 'play', tile: '6-3', end: 'right' }]);
  assert.deepEqual([views[6].lacks.s1, ends(6)], [[1, 3], [3, 4]], 'Bot 1 drew when the ends were 1 and 3');
  assert.deepEqual(frames[6].legalMoves.map((m) => (m as { tile: string }).tile).sort(), ['3-0', '4-4']);
  assert.deepEqual([ends(7), views[7].hand], [[3, 0], ['3-0']]);
  assert.deepEqual(views[8].lastHand, { hand: 1, out: 's0', side: 's0', points: 19, pips: { s0: 0, s1: 10, s2: 9 } });
  assert.equal(views[8].house.target, 100);
});
