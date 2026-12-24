// The words around an Oh Hell table: the move log, what is said aloud, and the story of a finished match.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import type { Frame, GameEvent, GameStory } from '@boardgamecommons/core';
import { finished } from '../../../core/test/finished.ts';
import { loadUi } from '../../hex/test/load-model.ts';
import game from '../src/index.ts';

const [{ describeEvent, sayEvent }, { story }] = await Promise.all(['events', 'story'].map((f) => loadUi(join(import.meta.dirname, `../ui/${f}.ts`))));
const names = { s0: 'You', s1: 'Maya', s2: 'Bot 2', s3: 'Leo' };
const say = (e: object) => [describeEvent(e as GameEvent, names), sayEvent(e as GameEvent, names)];
const minus = (n: number) => String(n).replace('-', '−');

test('the move log is in plain words, and said aloud without signs', () => {
  assert.deepEqual(say({ type: 'oh-hell.bid', seat: 's1', tricks: 0 }), ['bid 0', 'bid 0']);
  assert.deepEqual(say({ type: 'oh-hell.play', seat: 's1', card: 'QS' }), ['played Queen of spades (Q♠)', 'played Queen of spades']);
  assert.deepEqual(say({ type: 'oh-hell.trick-won', seat: 's3', cards: [] }), ['Leo won the trick', 'Leo won the trick']);
  const scored = { type: 'oh-hell.hand-scored', hand: 2, bids: { s0: 1, s1: 2, s2: 0, s3: 1 }, taken: { s0: 0, s1: 2, s2: 0, s3: 3 }, points: { s0: -1, s1: 12, s2: 10, s3: 0 } };
  assert.deepEqual(say(scored), [
    'Hand 2, exactly right: Maya +12, Bot 2 +10; missed: You −1, Leo 0',
    'Hand 2, exactly right: Maya plus 12, Bot 2 plus 10; missed: You minus 1, Leo 0',
  ]);
  assert.equal(say({ ...scored, taken: { s0: 0, s1: 0, s2: 1, s3: 0 }, points: { s0: 0, s1: 0, s2: 0, s3: 0 } })[0], 'Hand 2, nobody was right; You 0, Maya 0, Bot 2 0, Leo 0');
  assert.equal(say({ type: 'oh-hell.deal', hand: 3, dealer: 's1', size: 3, turned: '7H' })[0], 'Hand 3: 3 cards each, Seven of hearts (7♥) turned up for trumps');
  assert.equal(say({ type: 'oh-hell.deal', hand: 1, dealer: 's1', size: 1, turned: '7H' })[1], 'Hand 1: 1 card each, Seven of hearts turned up for trumps');
  assert.deepEqual(say({ type: 'oh-hell.game-over', winners: ['s1'] }), ['Game over: Maya won', null]);
  assert.deepEqual(say({ type: 'oh-hell.game-over', winners: ['s0', 's1', 's3'] }), ['Game over: You, Maya and Leo shared the win', null]);
  assert.deepEqual(say({ type: 'turn-timeout', seat: 's1' }), [null, null]);
});

/** A finished match from each hand's bids and tricks, one list per hand in seat order. */
function match(hands: [number[], number[]][]): Frame {
  const seats = hands[0][0].map((_, i) => `s${i}`);
  const by = (l: number[]) => Object.fromEntries(seats.map((s, i) => [s, l[i]]));
  const scores = seats.map(() => 0);
  const log = hands.map(([bids, taken], h) => {
    for (const [i, b] of bids.entries()) scores[i] += b === taken[i] ? 10 + b : 0;
    return { seq: h + 1, seat: 's0', events: [{ type: 'oh-hell.hand-scored', hand: h + 1, bids: by(bids), taken: by(taken), scores: by(scores) }] };
  });
  const winners = seats.filter((_, i) => scores[i] === Math.max(...scores));
  return { seats, log, outcome: { winners, scores: by(scores) } } as unknown as Frame;
}

test('the story tells a change of leader, a run of exact bids and a big bid', () => {
  const told = story(
    match([
      [[1, 0, 0], [1, 1, 0]],
      [[0, 1, 0], [0, 0, 2]],
      [[0, 1, 1], [0, 2, 1]],
      [[0, 2, 0], [1, 2, 0]],
      [[0, 10, 0], [2, 10, 1]],
    ]),
  ) as GameStory;
  assert.equal(told.how, 'By 1, 32 to 31');
  assert.deepEqual(told.turns, [
    { seq: 3, text: '{s0} was exactly right 3 hands running, up to hand 3' },
    { seq: 5, text: '{s1} bid 10 and made it in hand 5' },
    { seq: 5, text: '{s1} took the lead in hand 5' },
  ]);
  assert.equal(told.best.s1!.text, 'Bid 10 and took exactly 10 in hand 5');
  assert.equal(told.best.s0!.text, 'Bid 1 and took exactly 1 in hand 1');
});

test('a shared win and a game with nothing big in it are still told', () => {
  const told = story(match([[[0, 0, 0], [0, 0, 1]], [[0, 0, 0], [0, 0, 2]]])) as GameStory;
  assert.equal(told.how, 'Shared by 2 players on 20');
  assert.ok(told.turns.length >= 2);
  assert.equal(told.best.s2!.text, 'Took 2 tricks in hand 2');
});

test('every hand a story names went as it says, over long and short matches', async () => {
  for (const [players, seed, options] of [
    [3, 'story-19', { most: 'ten' }],
    [4, 'story-13', {}],
    [7, 'story-7', { scoring: 'misses' }],
  ] as const) {
    const { frame } = await finished(game, players, seed, options);
    const told = (await story(frame as Frame)) as GameStory;
    const { winners, scores } = frame.outcome!;
    assert.ok(told.how.includes(minus(scores![winners[0]])), told.how);
    assert.ok(told.turns.length >= 2 && told.turns.length <= 3);
    for (const t of told.turns) {
      const scored = frame.log.find((e) => e.seq === t.seq)!.events.find((e) => e.type === 'oh-hell.hand-scored') as any;
      assert.ok(t.text.endsWith(`hand ${scored.hand}`), t.text);
      const seat = /\{(s\d)\}/.exec(t.text)![1];
      const [bid, taken] = [scored.bids[seat], scored.taken[seat]];
      if (/made it|exactly right/.test(t.text)) assert.equal(bid, taken, t.text);
      if (/and took/.test(t.text)) assert.ok(t.text.includes(`bid ${bid} and took ${taken}`) && bid !== taken, t.text);
      if (/took the lead/.test(t.text)) assert.ok(Object.values<number>(scored.scores).every((n) => n <= scored.scores[seat]), t.text);
    }
    for (const [seat, moment] of Object.entries(told.best)) {
      const scored = frame.log.find((e) => e.seq === moment!.seq)!.events.find((e) => e.type === 'oh-hell.hand-scored') as any;
      if (/exactly|nothing/.test(moment!.text)) assert.equal(scored.bids[seat], scored.taken[seat], moment!.text);
    }
  }
});
