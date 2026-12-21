import { test } from 'node:test';
import assert from 'node:assert/strict';
import { describe } from '../src/log.ts';

const seats = ['s0', 's1', 's2', 's3'];
const names: Record<string, string> = { s0: 'You', s1: 'Maya', s2: 'Bot 1', s3: 'Leo' };
const name = (s: string) => names[s] ?? 'Open seat';

test('describe prefers GameEvent.summary when present', () => {
  assert.equal(describe({ type: 'custom.act', summary: 'did a thing', extra: { a: 1 } }, 's0', name, seats), 'did a thing');
});

test('describe formats primitives and preserves arrays and plain objects instead of dropping them', () => {
  assert.equal(describe({ type: 'hearts.play', seat: 's1', card: 'QS' }, 's1', name, seats), 'play QS');

  const trick = describe({ type: 'hearts.trick-won', seat: 's3', cards: ['9S', 'QS', '4S', '2S'], points: 13 }, 's1', name, seats);
  assert.equal(trick, 'trick won Leo cards (9S, QS, 4S, 2S) 13');

  const scored = describe(
    { type: 'hearts.hand-scored', hand: 1, points: { s0: 0, s1: 13, s2: 5, s3: 8 }, moon: null, scores: { s0: 0, s1: 13 } },
    's1',
    name,
    seats,
  );
  assert.match(scored, /points \(You: 0, Maya: 13, Bot 1: 5, Leo: 8\)/);
  assert.match(scored, /scores \(You: 0, Maya: 13\)/);
});

test('describe formats nested objects and skips empty arrays/objects', () => {
  const res = describe(
    { type: 'custom.trade', seat: 's0', offer: { wood: 2, wheat: 1 }, emptyArr: [], emptyObj: {}, hidden: true },
    's0',
    name,
    seats,
  );
  assert.equal(res, 'trade offer (wood: 2, wheat: 1)');
});
