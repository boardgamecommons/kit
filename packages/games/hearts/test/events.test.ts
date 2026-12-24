import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { loadUi } from '../../hex/test/load-model.ts';
import type * as Events from '../ui/events.ts';

const { describeEvent, sayEvent } = (await loadUi(join(import.meta.dirname, '../ui/events.ts'))) as typeof Events;

const seatNames = { s0: 'You', s1: 'Maya', s2: 'Bot 2', s3: 'Leo' };

test('Hearts describeEvent formats plays, tricks, hand scores, passes, and deals as plain text', () => {
  assert.equal(describeEvent({ type: 'hearts.play', seat: 's1', card: 'QS' }, seatNames), 'played Queen of spades (Q♠)');
  assert.equal(
    describeEvent({ type: 'hearts.trick-won', seat: 's3', cards: ['9S', 'QS', '4S', '2S'], points: 13 }, seatNames),
    'Leo won the trick (+13 pts: 9♠, Q♠, 4♠, 2♠)',
  );
  assert.equal(
    describeEvent({ type: 'hearts.trick-won', seat: 's0', cards: ['2C', '5C', '8C', 'JC'], points: 0 }, seatNames),
    'You won the trick (0 pts: 2♣, 5♣, 8♣, J♣)',
  );
  assert.equal(
    describeEvent(
      { type: 'hearts.hand-scored', hand: 1, points: { s0: 0, s1: 13, s2: 5, s3: 8 }, moon: null, scores: { s0: 0, s1: 13, s2: 5, s3: 8 } },
      seatNames,
    ),
    'Hand 1 scored — You +0 (0), Maya +13 (13), Bot 2 +5 (5), Leo +8 (8)',
  );
  assert.match(
    describeEvent(
      { type: 'hearts.hand-scored', hand: 2, points: { s0: 0, s1: 26, s2: 26, s3: 26 }, moon: 's0', scores: { s0: 0, s1: 39, s2: 31, s3: 34 } },
      seatNames,
    )!,
    /You shot the moon!/,
  );
  assert.equal(describeEvent({ type: 'hearts.pass-pick', seat: 's0' }, seatNames), 'chose a card to pass');
  assert.equal(
    describeEvent({ type: 'hearts.pass-received', seat: 's0', from: 's1', cards: ['QS', 'KH', '10D'] }, seatNames),
    'You received Q♠, K♥, 10♦ from Maya',
  );
  assert.equal(describeEvent({ type: 'hearts.pass-done', direction: 'left' }, seatNames), 'passing left complete');
  assert.equal(describeEvent({ type: 'hearts.deal', hand: 4, direction: 'hold' }, seatNames), 'Hand 4 dealt (no pass)');
  assert.equal(describeEvent({ type: 'hearts.game-over', winners: ['s0'], scores: { s0: 20, s1: 102 } }, seatNames), 'Game over — You won');
  assert.equal(describeEvent({ type: 'turn-timeout', seat: 's1' }, seatNames), null);
});

test('Hearts said aloud names cards in words, and leaves out what the status line says', () => {
  const say = (e: Record<string, unknown>) => sayEvent(e as Parameters<typeof sayEvent>[0], seatNames);
  assert.equal(say({ type: 'hearts.play', seat: 's1', card: 'QS' }), 'played Queen of spades');
  assert.equal(say({ type: 'hearts.trick-won', seat: 's3', cards: ['9S', 'QS'], points: 13 }), 'Leo won the trick, 13 points');
  assert.equal(say({ type: 'hearts.trick-won', seat: 's0', cards: ['2C'], points: 0 }), 'You won the trick');
  assert.equal(say({ type: 'hearts.pass-received', seat: 's0', from: 's1', cards: ['QS', '2H'] }), 'You received Queen of spades, Two of hearts from Maya');
  assert.equal(say({ type: 'hearts.pass-received', seat: 's2', from: 's0' }), null, 'cards you may not see');
  assert.equal(say({ type: 'hearts.hand-scored', hand: 2, points: { s0: 0, s1: 26 }, moon: 's0', scores: { s0: 0, s1: 39 } }), 'You shot the moon. Scores: You 0, Maya 39');
  assert.equal(say({ type: 'hearts.pass-done', direction: 'left' }), null);
});
