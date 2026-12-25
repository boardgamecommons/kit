// The Spades table: its words, what others may see touched, and the story of a finished match.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { frameFor, hostOf, startMatch, type Frame, type Game, type GameEvent, type GameStory } from '@boardgamecommons/core';
import { finished } from '../../../core/test/finished.ts';
import { touched } from '../../../presentation/test/touched.ts';
import { loadUi } from '../../hex/test/load-model.ts';
import game from '../src/index.ts';

const [{ model }, { touch }, { describeEvent, sayEvent }, { story }] = await Promise.all(['model', 'touch', 'events', 'story'].map((f) => loadUi(join(import.meta.dirname, `../ui/${f}.ts`))));
const names = { s0: 'You', s1: 'Maya', s2: 'Bot 2', s3: 'Leo' };
const SEATS = ['s0', 's1', 's2', 's3'];

test('no card in a hand, and no bid, is ever shared by touching it', async () => {
  const { told, looked, shared, unread } = await touched({ game, players: 4, seed: 'touch-1', model, touch, secret: (i) => i.id.startsWith('hand:') || i.id.startsWith('bid:'), moves: 62 });
  assert.deepEqual(told.slice(0, 5), []);
  assert.deepEqual([...unread], [], 'a room passes on every name');
  assert.ok(looked > 1000, `only ${looked} things pressed`);
  assert.deepEqual([...shared].sort(), ['pair', 'seat', 'taken', 'trick']);
});

test('every bid is a target of at least 44 px on a 390 px phone, and nil goes when the table has none', async () => {
  const host = hostOf(game as unknown as Game);
  for (const nil of [true, false]) {
    const frame = await frameFor(host, await startMatch(host, { version: 'test', seats: SEATS, bots: [], seed: 'bids', options: { nil, bags: true, target: 500 } }), 's0');
    const scene = model({ t: 'frame', frame, pending: null }, true, null);
    const bids = scene.items.filter((i: any) => i.kind === 'bid');
    assert.equal(bids.length, nil ? 14 : 13);
    assert.ok(bids.every((i: any) => i.moveIndex !== undefined && (i.w * 390) / scene.width >= 44 && (i.h * 390) / scene.width >= 44));
    assert.equal(scene.items.some((i: any) => i.label === 'Bid nil'), nil);
    const other = model({ t: 'frame', frame: { ...frame, seat: null, legalMoves: [] }, pending: null }, true, null);
    assert.ok(!other.items.some((i: any) => i.kind === 'bid'), 'a spectator has nothing to bid');
  }
});

test('the move log is in plain words, and said aloud without signs', () => {
  const say = (e: object) => [describeEvent(e as GameEvent, names), sayEvent(e as GameEvent, names)];
  assert.deepEqual(say({ type: 'spades.bid', seat: 's1', tricks: 4 }), ['bid 4', 'bid 4']);
  assert.deepEqual(say({ type: 'spades.bid', seat: 's1', tricks: 0 }), ['bid nil', 'bid nil']);
  assert.deepEqual(say({ type: 'spades.play', seat: 's1', card: 'QS' }), ['played Queen of spades (Q♠)', 'played Queen of spades']);
  assert.deepEqual(say({ type: 'spades.trick-won', seat: 's3', cards: [] }), ['Leo won the trick', 'Leo won the trick']);
  const scored = {
    type: 'spades.hand-scored',
    hand: 2,
    result: { Gold: { bid: 4, taken: 6, contract: 42, nil: 100, penalty: 100, points: 42, bags: 1 }, Silver: { bid: 8, taken: 7, contract: -80, nil: 0, penalty: 0, points: -80, bags: 3 } },
    scores: { Gold: 90, Silver: -20 },
  };
  assert.deepEqual(say(scored), [
    'Hand 2: Gold +42 (6 of 4, nil +100, ten bags −100), now 90; Silver −80 (7 of 8), now −20',
    'Hand 2: Gold plus 42 (6 of 4, nil plus 100, ten bags minus 100), now 90; Silver minus 80 (7 of 8), now minus 20',
  ]);
  assert.deepEqual(say({ type: 'spades.deal', hand: 3, dealer: 's1' }), ['Hand 3 dealt by Maya', null]);
  assert.deepEqual(say({ type: 'spades.game-over', team: 'Gold' }), ['Game over: Gold won', null]);
  assert.deepEqual(say({ type: 'turn-timeout', seat: 's1' }), [null, null]);
});

test('the story gives the margin, and every hand it names went as it says', async () => {
  for (const seed of ['story-1', 'story-2']) {
    const { frame } = await finished(game, 4, seed);
    const told = (await story(frame as Frame)) as GameStory;
    const [high, low] = Object.values(frame.outcome!.teamScores!).sort((a, b) => b - a);
    assert.equal(told.how, `By ${high - low}, ${String(high).replace('-', '−')} to ${String(low).replace('-', '−')}`);
    assert.deepEqual(Object.keys(told.best).sort(), SEATS);
    assert.ok(told.turns.length >= 2);
    for (const t of told.turns) {
      const scored = frame.log.find((e) => e.seq === t.seq)!.events.find((e) => e.type === 'spades.hand-scored') as any;
      assert.ok(t.text.endsWith(`in hand ${scored.hand}`), t.text);
      const pair = scored.result[t.text.startsWith('{s0}') || t.text.startsWith('{s2}') ? 'Gold' : 'Silver'];
      if (/fell short/.test(t.text)) assert.ok(pair.taken < pair.bid || pair.contract < 0);
      if (/made/.test(t.text)) assert.ok(pair.contract > 0);
      if (/held a nil/.test(t.text)) assert.ok(pair.nil >= 0);
    }
  }
});

test('the final board shows both scores and no cards', async () => {
  const { frame } = await finished(game, 4, 'story-1');
  const scene = model({ t: 'frame', frame, pending: null }, false, null);
  for (const [pair, n] of Object.entries(frame.outcome!.teamScores!)) assert.equal(scene.labels.find((l: any) => l.id === `points:${pair}`).text, String(n).replace('-', '−'));
  assert.ok(!scene.items.some((i: any) => i.kind === 'card'));
  const ids = scene.labels.map((l: any) => l.id);
  assert.equal(new Set(ids).size, ids.length, 'no two labels share an id');
  assert.match(scene.status, /^Game over: .+ and .+ won\.$/);
});
