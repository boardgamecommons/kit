import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Frame, Tutorial } from '@boardgamecommons/core';
import { holdsUp, lessonFrames } from '../../../core/test/lesson.ts';
import { loadUi } from '../../hex/test/load-model.ts';
import game from '../src/index.ts';

const tutorial = JSON.parse(readFileSync(join(import.meta.dirname, '../tutorial.json'), 'utf8')) as Tutorial;
const { model } = await loadUi(join(import.meta.dirname, '../ui/model.ts'));

test('the lesson plays through, points at what is there, and fails once a move it teaches is gone', () => holdsUp(game, tutorial, model));

test('White’s move opens the corner, and taking it turns three', async () => {
  const frames = await lessonFrames(game, tutorial);
  const corner = (f: Frame) => f.legalMoves.some((m) => (m as { x: number }).x === 7 && (m as { y: number }).y === 7);
  assert.deepEqual(frames.map(corner), [false, false, false, false, false, true, false, false]);
  const placed = frames[6].log.flatMap((e) => e.events).filter((e) => e.type === 'placed' && e.seat === 's0');
  assert.deepEqual(placed.at(-1), { type: 'placed', seat: 's0', x: 7, y: 7, turned: 3 });
});
