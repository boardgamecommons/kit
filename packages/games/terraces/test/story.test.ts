import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import type { Frame, GameStory } from '@boardgamecommons/core';
import { finished } from '../../../core/test/finished.ts';
import { loadUi } from '../../hex/test/load-model.ts';
import game from '../src/index.ts';

const ui = await loadUi(join(import.meta.dirname, '../ui/story.ts'));
const story = ui.story as (frame: Frame) => GameStory | Promise<GameStory>;

test('a Terraces match from a fixed seed tells how it was won, what swung it and everyone at their best', async () => {
  const { frame } = await finished(game, 3, 'story-1');
  assert.deepEqual(frame.outcome!.scores, { s0: 62, s1: 44, s2: 56 });
  assert.deepEqual(await story(frame), {
    how: 'By 6, 62 to 56',
    turns: [
      { seq: 59, text: '{s2} made a vine bed of 9' },
      { seq: 65, text: '{s2} made a vine bed of 10' },
      { seq: 67, text: '{s0} made a pond bed of 10 and stayed ahead' },
    ],
    best: { s0: { seq: 67, text: 'Made a pond bed of 10' }, s1: { seq: 51, text: 'Made a vine bed of 8' }, s2: { seq: 65, text: 'Made a vine bed of 10' } },
  });
});

test('the winner really did stay ahead from the move that says so', async () => {
  for (const seed of ['story-1', 'story-2', 'story-3', 'story-4']) {
    const { frame } = await finished(game, 4, seed);
    const { turns } = await story(frame);
    const ahead = turns.find((t) => t.text.endsWith('and stayed ahead'));
    const [winner, second] = frame.outcome!.winners;
    assert.equal(Boolean(ahead), second === undefined, seed);
    if (!ahead) continue;
    const score: Record<string, number> = Object.fromEntries(frame.seats.map((s) => [s, 0]));
    for (const e of frame.log)
      for (const ev of e.events) {
        if (ev.type !== 'terraces.place') continue;
        const led = frame.seats.every((s) => s === winner || score[s] < score[winner]);
        if (e.seq === ahead.seq) assert.ok(!led, `${seed}: already ahead`);
        score[String(ev.seat)] += Number(ev.points);
        if (e.seq >= ahead.seq) assert.ok(frame.seats.every((s) => s === winner || score[s] < score[winner]), `${seed}: caught at ${e.seq}`);
      }
  }
});
