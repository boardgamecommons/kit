import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Tutorial } from '@boardgamecommons/core';
import { holdsUp, lessonFrames } from '../../../core/test/lesson.ts';
import { loadUi } from '../../hex/test/load-model.ts';
import game from '../src/index.ts';

const tutorial = JSON.parse(readFileSync(join(import.meta.dirname, '../tutorial.json'), 'utf8')) as Tutorial;

test('the lesson plays through, points at what is there, and fails once a move it teaches is gone', async () => {
  const { model } = await loadUi(join(import.meta.dirname, '../ui/model.ts'));
  await holdsUp(game, tutorial, model);
});

test('the lesson has a move that must be made, two choices of what to take, a trap that wins three for one, and a king going back', async () => {
  const frames = await lessonFrames(game, tutorial);
  const open = (step: number) => frames[step - 1].legalMoves.map((m) => (m as { path: number[] }).path);
  assert.deepEqual(open(4), [[16, 23]]);
  assert.deepEqual(open(6), [[5, 14], [6, 13, 22]]);
  assert.deepEqual(open(10), [[7, 16, 23], [8, 15, 24, 31]]);
  assert.deepEqual(open(12), [[31, 22]]);
  const moved = frames[10].log.flatMap((e) => e.events).filter((e) => e.type === 'moved');
  assert.deepEqual(moved.at(-1), { type: 'moved', seat: 's0', path: [8, 15, 24, 31], taken: [11, 19, 27], crowned: true });
  const { board } = frames[12].view as { board: (string | null)[] };
  const left = (side: string) => board.filter((man) => man?.[0].toLowerCase() === side).length;
  assert.deepEqual([left('b'), left('w')], [8, 5], 'the men the last step counts');
});
