// Euchre in words: the move log, what is said aloud, and the story of a finished match.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import type { Frame, GameEvent, GameStory } from '@boardgamecommons/core';
import { finished } from '../../../core/test/finished.ts';
import { loadUi } from '../../hex/test/load-model.ts';
import game, { type HandResult } from '../src/index.ts';
import { handPoints } from '../src/score.ts';

const [{ describeEvent, sayEvent }, { story }] = await Promise.all(['events', 'story'].map((f) => loadUi(join(import.meta.dirname, `../ui/${f}.ts`))));
const names = { s0: 'You', s1: 'Maya', s2: 'Bot 2', s3: 'Leo' };
const SEATS = ['s0', 's1', 's2', 's3'];
const say = (e: object) => [describeEvent(e as GameEvent, names), sayEvent(e as GameEvent, names)];
const same = (text: string) => [text, text];

test('the move log is in plain words, and said aloud without signs', () => {
  const call = (call: string, trump?: string) => say({ type: 'euchre.call', seat: 's1', call, ...(trump ? { trump } : {}) });
  assert.deepEqual(call('pass'), same('passed'));
  assert.deepEqual(call('order', 'H'), same('ordered up hearts'));
  assert.deepEqual(call('order-alone', 'S'), same('ordered up spades, alone'));
  assert.deepEqual(call('name-C'), same('named clubs'));
  assert.deepEqual(call('name-C-alone'), same('named clubs, alone'));
  assert.deepEqual(say({ type: 'euchre.picked-up', seat: 's3', card: '9H' }), ['Leo took the Nine of hearts (9♥)', 'Leo took the Nine of hearts']);
  assert.deepEqual(say({ type: 'euchre.laid-away', seat: 's3' }), same('laid a card away'));
  assert.deepEqual(say({ type: 'euchre.play', seat: 's1', card: 'JD' }), ['played Jack of diamonds (J♦)', 'played Jack of diamonds']);
  assert.deepEqual(say({ type: 'euchre.trick-won', seat: 's3', cards: [] }), same('Leo won the trick'));
  assert.deepEqual(say({ type: 'euchre.thrown-in', hand: 2 }), same('Hand 2 thrown in: everyone passed twice'));
  assert.deepEqual(say({ type: 'euchre.deal', hand: 3, dealer: 's1', turned: 'QS' }), ['Hand 3 dealt by Maya, with the Queen of spades (Q♠) turned up', 'Queen of spades turned up']);
  assert.deepEqual(say({ type: 'euchre.game-over', team: 'Gold' }), ['Game over: Gold won', null]);
  assert.deepEqual(say({ type: 'turn-timeout', seat: 's1' }), [null, null]);
});

test('a scored hand says who called, how it went, and both scores', () => {
  const scored = (result: Partial<HandResult>, scores: object) => say({ type: 'euchre.hand-scored', result: { hand: 4, maker: 's1', team: 'Silver', alone: false, trump: 'H', ...result }, scores });
  assert.deepEqual(scored({ taken: 3, to: 'Silver', points: 1 }, { Gold: 6, Silver: 4 }), [
    'Hand 4: Maya called hearts, and Silver took 3 of 5. Silver +1, now 4; Gold 6',
    'Hand 4: Maya called hearts, and Silver took 3 of 5. Silver plus 1, now 4; Gold 6',
  ]);
  assert.equal(scored({ taken: 2, to: 'Gold', points: 2 }, { Gold: 8, Silver: 3 })[0], 'Hand 4: Maya called hearts, and Silver took only 2 of 5 and were euchred. Gold +2, now 8; Silver 3');
  assert.equal(scored({ taken: 5, alone: true, to: 'Silver', points: 4 }, { Gold: 6, Silver: 7 })[0], 'Hand 4: Maya called hearts alone, and Silver took 5 of 5. Silver +4, now 7; Gold 6');
});

/** A finished match as a spectator's log: each hand's result, and the tricks each seat took in it. */
function told(hands: { result: HandResult; tricks: string }[], teamScores: Record<string, number>): GameStory {
  const log = hands.map(({ result, tricks }, i) => ({ seq: (i + 1) * 10, seat: 's0', events: [...[...tricks].map((n) => ({ type: 'euchre.trick-won', seat: `s${n}` })), { type: 'euchre.hand-scored', result }] }));
  const winners = teamScores.Gold > teamScores.Silver ? ['s0', 's2'] : ['s1', 's3'];
  return story({ seats: SEATS, log, outcome: { winners, teamScores } } as unknown as Frame);
}
const result = (hand: number, maker: string, taken: number, alone = false): HandResult => {
  const team = maker === 's0' || maker === 's2' ? 'Gold' : 'Silver';
  const points = handPoints(taken, alone);
  return { hand, maker, team, alone, trump: 'H', taken, to: points > 0 ? team : team === 'Gold' ? 'Silver' : 'Gold', points: Math.abs(points) };
};

test('the story picks the euchres, the lone hand and the clean sweep over a hand that only made its point', () => {
  const s = told(
    [
      { result: result(1, 's0', 3), tricks: '00213' },
      { result: result(2, 's1', 1), tricks: '02021' },
      { result: result(3, 's2', 5, true), tricks: '22222' },
      { result: result(4, 's3', 5), tricks: '33133' },
      { result: result(5, 's0', 2, true), tricks: '00131' },
    ],
    { Gold: 10, Silver: 6 },
  );
  assert.equal(s.how, 'By 4, 10 to 6');
  assert.deepEqual(s.turns, [
    { seq: 20, text: '{s0} and {s2} euchred {s1} and {s3} in hand 2' },
    { seq: 30, text: '{s2} took all five tricks alone in hand 3' },
    { seq: 50, text: '{s1} and {s3} euchred {s0}, who went alone, in hand 5' },
  ]);
  assert.deepEqual(s.best, {
    s0: { seq: 20, text: 'Took 2 tricks in a euchre in hand 2' },
    s1: { seq: 50, text: 'Took 2 tricks in a euchre in hand 5' },
    s2: { seq: 30, text: 'Called hearts alone and took all five tricks in hand 3' },
    s3: { seq: 40, text: 'Called hearts and took all five tricks in hand 4' },
  });
});

test('the story of a played match gives its margin, and every hand it names went as it says', async () => {
  for (const seed of ['story-1', 'story-2', 'story-3']) {
    const { frame } = await finished(game, 4, seed);
    const s = (await story(frame)) as GameStory;
    const [high, low] = Object.values(frame.outcome!.teamScores!).sort((a, b) => b - a);
    assert.equal(s.how, `By ${high - low}, ${high} to ${low}`);
    assert.ok(s.turns.length >= 2);
    for (const m of [...s.turns, ...Object.values(s.best)]) {
      const r = frame.log.find((e) => e.seq === m.seq)!.events.find((e) => e.type === 'euchre.hand-scored')!.result as HandResult;
      assert.ok(m.text.endsWith(`in hand ${r.hand}`), m.text);
      if (/euchre/.test(m.text)) assert.ok(r.taken < 3, m.text);
      if (/all five/.test(m.text)) assert.equal(r.taken, 5, m.text);
      if (/alone/.test(m.text)) assert.ok(r.alone, m.text);
      if (/made/.test(m.text)) assert.ok(r.taken === 3 || r.taken === 4, m.text);
    }
  }
});
