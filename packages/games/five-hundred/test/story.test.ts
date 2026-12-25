// 500 in words: the move log, what is said aloud, and the story of a finished match.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import type { Frame, GameEvent, GameStory } from '@boardgamecommons/core';
import { finished } from '../../../core/test/finished.ts';
import { loadUi } from '../../hex/test/load-model.ts';
import game, { type HandResult } from '../src/index.ts';
import { TRICK, bidPoints, bidValue, made } from '../src/score.ts';

const [{ describeEvent, sayEvent }, { story }] = await Promise.all(['events', 'story'].map((f) => loadUi(join(import.meta.dirname, `../ui/${f}.ts`))));
const names = { s0: 'You', s1: 'Maya', s2: 'Bot 2', s3: 'Leo' };
const SEATS = ['s0', 's1', 's2', 's3'];
const say = (e: object) => [describeEvent(e as GameEvent, names), sayEvent(e as GameEvent, names)];
const same = (text: string) => [text, text];

/** Every kind of hand's result, for a pair or for a player on their own. */
function result(hand: number, bidder: string, bid: string, taken: number): HandResult {
  const [side, other] = SEATS.indexOf(bidder) % 2 ? ['Silver', 'Gold'] : ['Gold', 'Silver'];
  return { hand, bidder, side, bid, taken, made: made(bid, taken), points: { [side]: bidPoints(bid, taken), [other]: /misere/.test(bid) ? 0 : (10 - taken) * TRICK } };
}

test('the move log is in plain words, and said aloud without signs', () => {
  const call = (call: string) => say({ type: 'five-hundred.call', seat: 's1', call });
  assert.deepEqual(call('pass'), same('passed'));
  assert.deepEqual(call('7-H'), same('bid 7 hearts'));
  assert.deepEqual(call('8-N'), same('bid 8 no trumps'));
  assert.deepEqual(call('open-misere'), same('bid open misère'));
  assert.deepEqual(say({ type: 'five-hundred.took-kitty', seat: 's3', bid: '6-S' }), same('Leo won the bidding with 6 spades and took the kitty'));
  assert.deepEqual(say({ type: 'five-hundred.laid-away', seat: 's3' }), same('laid three cards away'));
  assert.deepEqual(say({ type: 'five-hundred.named-joker', seat: 's3', suit: 'C' }), same('made the joker the highest of clubs'));
  assert.deepEqual(say({ type: 'five-hundred.play', seat: 's1', card: 'JD' }), ['played Jack of diamonds (J♦)', 'played Jack of diamonds']);
  assert.deepEqual(say({ type: 'five-hundred.play', seat: 's1', card: 'X', as: 'S' }), same('played the joker as spades'));
  assert.deepEqual(say({ type: 'five-hundred.trick-won', seat: 's3', cards: [] }), same('Leo won the trick'));
  assert.deepEqual(say({ type: 'five-hundred.thrown-in', hand: 2 }), same('Hand 2 thrown in: everyone passed'));
  assert.deepEqual(say({ type: 'five-hundred.deal', hand: 3, dealer: 's1' }), ['Hand 3 dealt by Maya', null]);
  assert.deepEqual(say({ type: 'five-hundred.game-over', won: ['Gold'] }), ['Game over: Gold won', null]);
  assert.deepEqual(say({ type: 'five-hundred.game-over', won: ['s1', 's3'] })[0], 'Game over: Maya and Leo won');
  assert.deepEqual(say({ type: 'turn-timeout', seat: 's1' }), [null, null]);
});

test('a scored hand says what was bid, how it went, and every score', () => {
  const scored = (r: HandResult, scores: object) => say({ type: 'five-hundred.hand-scored', result: r, scores });
  assert.deepEqual(scored(result(4, 's1', '7-H', 8), { Gold: 60, Silver: 240 }), [
    'Hand 4: Maya bid 7 hearts, and Silver took 8 of 10. Silver +200, now 240; Gold +20, now 60',
    'Hand 4: Maya bid 7 hearts, and Silver took 8 of 10. Silver plus 200, now 240; Gold plus 20, now 60',
  ]);
  assert.deepEqual(scored(result(4, 's1', '7-H', 5), { Gold: 60, Silver: -160 }), [
    'Hand 4: Maya bid 7 hearts, and Silver took only 5 of the 7 needed. Silver −200, now −160; Gold +50, now 60',
    'Hand 4: Maya bid 7 hearts, and Silver took only 5 of the 7 needed. Silver minus 200, now minus 160; Gold plus 50, now 60',
  ]);
  assert.equal(scored(result(2, 's0', 'misere', 0), { Gold: 250, Silver: 0 })[0], 'Hand 2: You bid misère, and Gold took no tricks. Gold +250, now 250; Silver 0');
  assert.equal(scored(result(2, 's0', 'misere', 1), { Gold: -250, Silver: 0 })[0], 'Hand 2: You bid misère, and Gold took a trick. Gold −250, now −250; Silver 0');
});

/** A finished match as a spectator's log: each hand's result, and who took its tricks. */
function told(hands: { result: HandResult; tricks: string }[], teamScores: Record<string, number>, winner: string): GameStory {
  const log = hands.map(({ result, tricks }, i) => ({ seq: (i + 1) * 10, seat: 's0', events: [...[...tricks].map((n) => ({ type: 'five-hundred.trick-won', seat: `s${n}` })), { type: 'five-hundred.hand-scored', result }] }));
  return story({ seats: SEATS, log, outcome: { winners: winner === 'Gold' ? ['s0', 's2'] : ['s1', 's3'], teamScores } } as unknown as Frame);
}

test('the story picks the bids that moved the score most, and each player’s best hand', () => {
  const s = told(
    [
      { result: result(1, 's0', '6-S', 7), tricks: '0000220131' },
      { result: result(2, 's1', '8-H', 6), tricks: '1133310022' },
      { result: result(3, 's2', '7-C', 10), tricks: '2222222200' },
      { result: result(4, 's3', 'misere', 1), tricks: '003' },
    ],
    { Gold: 510, Silver: -470 },
    'Gold',
  );
  assert.equal(s.how, 'Reached 510, against −470');
  assert.deepEqual(s.turns.map((t) => t.text), ['{s1} fell short in 8 hearts in hand 2, and lost 300', '{s2} made 7 clubs in hand 3, for 250', '{s3} fell short in misère in hand 4, and lost 250']);
  assert.deepEqual(s.best.s2, { seq: 30, text: 'Bid 7 clubs and took all ten tricks in hand 3' });
  assert.deepEqual([s.best.s0, s.best.s1].map((b) => b.text), ['Helped break a misère in hand 4', 'Took 3 tricks in hand 2']);
  assert.equal(told([{ result: result(1, 's1', '10-N', 6), tricks: '1' }], { Gold: 40, Silver: -520 }, 'Gold').how, 'Silver fell to −520');
});

test('the story of a played match gives its end, and every hand it names went as it says', async () => {
  for (const [players, seed] of [[4, 'story-1'], [4, 'story-2'], [3, 'story-3'], [3, 'story-4']] as const) {
    const { frame } = await finished(game, players, seed);
    const s = (await story(frame)) as GameStory;
    assert.match(s.how, /^(Reached \d+, against −?\d+( and −?\d+)?|.+ fell to −\d+)$/);
    assert.ok(s.turns.length >= 1);
    for (const m of [...s.turns, ...Object.values(s.best)]) {
      const r = frame.log.find((e) => e.seq === m.seq)!.events.find((e) => e.type === 'five-hundred.hand-scored')!.result as HandResult;
      assert.match(m.text, new RegExp(`in hand ${r.hand}(,|$)`));
      if (/fell short|to stop|break/.test(m.text)) assert.ok(!r.made, m.text);
      if (/ made |made it|all ten/.test(m.text)) assert.ok(r.made, m.text);
      const worth = m.text.match(/(?:for|and lost) (\d+)$/);
      if (worth) assert.equal(Number(worth[1]), r.made && r.taken === 10 ? Math.max(250, bidValue(r.bid)) : bidValue(r.bid), m.text);
    }
  }
});
