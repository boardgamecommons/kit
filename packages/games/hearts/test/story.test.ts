import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import type { Frame, GameStory } from '@boardgamecommons/core';
import { finished } from '../../../core/test/finished.ts';
import { loadUi } from '../../hex/test/load-model.ts';
import game from '../src/index.ts';

const ui = await loadUi(join(import.meta.dirname, '../ui/story.ts'));
const story = ui.story as (frame: Frame) => GameStory | Promise<GameStory>;

test('a Hearts match from a fixed seed tells how it was won, what swung it and everyone at their best', async () => {
  const { frame } = await finished(game, 4, 'story-1');
  assert.deepEqual(frame.outcome!.scores, { s0: 57, s1: 72, s2: 112, s3: 97 });
  assert.deepEqual(await story(frame), {
    how: 'By 15, 57 to 72',
    turns: [
      { seq: 264, text: '{s1} took the queen of spades and 1 point more in hand 5' },
      { seq: 644, text: '{s0} took the queen of spades and 1 point more in hand 12' },
      { seq: 688, text: '{s0} took the queen of spades in hand 13' },
    ],
    best: {
      s0: { seq: 372, text: 'Gave {s2} the queen of spades in hand 7' },
      s1: { seq: 644, text: 'Gave {s0} the queen of spades in hand 12' },
      s2: { seq: 420, text: 'Gave {s3} the queen of spades in hand 8' },
      s3: { seq: 464, text: 'Gave {s1} the queen of spades in hand 9' },
    },
  });
});

test('every trick it names was played as it says', async () => {
  for (const seed of ['story-1', 'story-2', 'story-3']) {
    const { frame } = await finished(game, 4, seed);
    const { turns } = await story(frame);
    assert.ok(turns.length >= 2);
    for (const t of turns) {
      if (/shot the moon/.test(t.text)) continue;
      const won = frame.log.find((e) => e.seq === t.seq)!.events.find((e) => e.type === 'hearts.trick-won')!;
      assert.ok(t.text.startsWith(`{${won.seat}} took`), t.text);
      assert.equal((won.cards as string[]).includes('QS'), t.text.includes('queen of spades'));
    }
  }
});

test('a moon counts as one swing, and is the best thing its shooter did', async () => {
  const { frame } = await finished(game, 4, 'moon-2');
  const s = await story(frame);
  assert.deepEqual(s.turns[0], { seq: 276, text: '{s0} shot the moon in hand 5' });
  assert.deepEqual(s.best.s0, { seq: 276, text: 'Shot the moon in hand 5' });
  const scored = frame.log.find((e) => e.seq === 276)!.events.find((e) => e.type === 'hearts.hand-scored')!;
  assert.equal(scored.moon, 's0');
});

test('a shared win says so', async () => {
  const { frame } = await finished(game, 4, 'story-1');
  const s = await story({ ...frame, outcome: { winners: ['s0', 's1'], scores: { s0: 57, s1: 57, s2: 112, s3: 97 } } });
  assert.equal(s.how, 'Level on 57');
});

test('the final board shows the final scores alone: the last hand is already in them', async () => {
  const { model } = await loadUi(join(import.meta.dirname, '../ui/model.ts'));
  const { frame } = await finished(game, 4, 'story-1');
  assert.ok(Object.values((frame.view as any).handPoints as Record<string, number>).some((n) => n > 0), 'the last hand scored');
  const scene = (model as any)({ t: 'frame', frame, pending: null }, false, null);
  const text = (id: string) => scene.labels.find((l: any) => l.id === id).text;
  for (const s of frame.seats) assert.equal(text(`score:${s}`), String(frame.outcome!.scores![s]));
  assert.ok(scene.items.filter((i: any) => i.kind === 'seat').every((i: any) => /: \d+ points$/.test(i.label)));
});
