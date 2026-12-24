// Dominoes in words: the move log, what is said aloud, and the story of a finished match.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import type { GameEvent, GameStory } from '@boardgamecommons/core';
import { finished } from '../../../core/test/finished.ts';
import { loadUi } from '../../hex/test/load-model.ts';
import game, { type HandResult } from '../src/index.ts';

const [{ describeEvent, sayEvent }, { story }] = await Promise.all(['events', 'story'].map((f) => loadUi(join(import.meta.dirname, `../ui/${f}.ts`))));
const names = { s0: 'You', s1: 'Maya', s2: 'Bot 2', s3: 'Leo' };
const say = (e: object) => [describeEvent(e as GameEvent, names), sayEvent(e as GameEvent, names)];
const same = (text: string) => [text, text];

test('the move log is in plain words, and said aloud without signs', () => {
  assert.deepEqual(say({ type: 'dominoes.play', seat: 's1', tile: '6-3', end: 'left', open: 9 }), same('played the 6 3 at the left end'));
  assert.deepEqual(say({ type: 'dominoes.play', seat: 's1', tile: '5-5', end: null, open: 10 }), same('played the double 5'));
  assert.deepEqual(say({ type: 'dominoes.scored', seat: 's1', points: 15, score: 40 }), ['Maya +15, now 40', 'Maya plus 15, now 40']);
  assert.deepEqual(say({ type: 'dominoes.draw', seat: 's1' }), same('drew a tile'));
  assert.deepEqual(say({ type: 'dominoes.pass', seat: 's1' }), same('passed'));
  assert.deepEqual(say({ type: 'dominoes.ready', seat: 's1' }), ['is ready for the next hand', null]);
  assert.deepEqual(say({ type: 'dominoes.deal', hand: 3, leader: 's1' }), same('Hand 3 dealt. Maya begins'));
  assert.deepEqual(say({ type: 'dominoes.deal', hand: 3, leader: 's0' }), same('Hand 3 dealt. You begin'));
  assert.deepEqual(say({ type: 'dominoes.game-over', side: 'Gold', scores: {} }), ['Game over: Gold won', null]);
  assert.deepEqual(say({ type: 'turn-timeout', seat: 's1' }), [null, null]);
});

test('a finished hand says how it ended and what it scored', () => {
  const over = (result: Partial<HandResult>, scores: object) => say({ type: 'dominoes.hand-over', result: { hand: 4, pips: {}, ...result }, scores })[0];
  assert.equal(over({ out: 's3', side: 'Silver', points: 12 }, { Gold: 3, Silver: 40 }), 'Hand 4: Leo went out. Silver +12, now 40');
  assert.equal(over({ out: null, side: 's1', points: 9 }, { s1: 30 }), 'Hand 4: blocked. Maya +9, now 30');
  assert.equal(over({ out: null, side: null, points: 0 }, {}), 'Hand 4: blocked. Two were level, so nobody scores');
});

test('the story gives the margin, and every moment it names happened as it says', async () => {
  for (const [n, seed, options] of [[2, 'story-1', {}], [3, 'story-2', { rules: 'block' }], [4, 'story-3', { rules: 'fives', pairs: true }]] as const) {
    const { frame } = await finished(game, n, seed, options);
    const s = (await story(frame)) as GameStory;
    const totals = Object.values(frame.outcome!.teamScores ?? frame.outcome!.scores!).sort((a, b) => b - a);
    assert.ok(s.how.endsWith(`by ${totals[0] - totals[1]}: ${totals[0]} to ${totals[1]}`), s.how);
    assert.ok(s.turns.length >= 2);
    for (const m of [...s.turns, ...Object.values(s.best)]) {
      const events = frame.log.find((e) => e.seq === m.seq)!.events;
      const points = Number(/(?:for|made) (\d+)/i.exec(m.text)![1]);
      if (/from the ends/.test(m.text)) assert.ok(events.some((e) => e.type === 'dominoes.scored' && e.points === points), m.text);
      else {
        const r = events.find((e) => e.type === 'dominoes.hand-over')!.result as HandResult;
        assert.equal(r.points, points, m.text);
        assert.ok(m.text.endsWith(`in hand ${r.hand}`), m.text);
        assert.equal(r.out === null, /blocked/.test(m.text), m.text);
      }
    }
  }
});
