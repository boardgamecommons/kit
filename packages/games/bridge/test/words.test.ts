// Bridge in words: the move log, what is said aloud, and the story of a finished match.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import type { Frame, GameEvent, GameStory } from '@boardgamecommons/core';
import { finished } from '../../../core/test/finished.ts';
import { loadUi } from '../../hex/test/load-model.ts';
import bridge, { type HandResult } from '../src/index.ts';
import { TEAMS, duplicate, type Contract } from '../src/score.ts';

const [{ describeEvent, sayEvent }, { story }] = await Promise.all(['events', 'story'].map((f) => loadUi(join(import.meta.dirname, `../ui/${f}.ts`))));
const [NS, EW] = TEAMS;
const names = { s0: 'You', s1: 'Maya', s2: 'Bot 2', s3: 'Leo' };
const SEATS = ['s0', 's1', 's2', 's3'];
const say = (e: object) => [describeEvent(e as GameEvent, names), sayEvent(e as GameEvent, names)];
const same = (text: string) => [text, text];

function result(hand: number, declarer: string, contract: Contract, taken: number, more: Partial<HandResult> = {}): HandResult {
  const [side, other] = SEATS.indexOf(declarer) % 2 ? [EW, NS] : [NS, EW];
  const n = duplicate(contract, false, taken);
  return { hand, contract, declarer, side, taken, points: { [NS]: 0, [EW]: 0, [n < 0 ? other : side]: Math.abs(n) }, honours: [], below: 0, bonus: null, ...more };
}

test('the move log says what was called and what it means, in plain words', () => {
  const call = (call: string, says: string) => say({ type: 'bridge.call', seat: 's1', call, says });
  assert.deepEqual(call('1-S', '12 to 21 points, 5 or more spades'), same('bid 1 spade: 12 to 21 points, 5 or more spades'));
  assert.deepEqual(call('3-N', 'To play'), same('bid 3 no trumps: to play'));
  assert.deepEqual(call('pass', 'Not enough to open'), same('passed: not enough to open'));
  assert.deepEqual(call('double', 'For the other suits'), same('doubled: for the other suits'));
  assert.deepEqual(say({ type: 'bridge.contract', declarer: 's1', dummy: 's3', bid: '4-H', doubled: 2 }), same('Maya to play 4 hearts doubled. Dummy: Leo'));
  assert.deepEqual(say({ type: 'bridge.passed-out', hand: 2 }), same('Hand 2: everyone passed'));
  assert.deepEqual(say({ type: 'bridge.play', seat: 's1', card: 'JD' }), ['played Jack of diamonds (J♦)', 'played Jack of diamonds']);
  assert.deepEqual(say({ type: 'bridge.trick-won', seat: 's3', cards: [] }), same('Leo won the trick'));
  assert.deepEqual(say({ type: 'bridge.deal', hand: 2, dealer: 's3', vulnerable: [NS] }), same('Hand 2 dealt by Leo. Vulnerable: North–South'));
  assert.deepEqual(say({ type: 'bridge.deal', hand: 8, dealer: 's1', vulnerable: [] }), same('Hand 8 dealt by Maya. Vulnerable: neither side'));
  assert.deepEqual(say({ type: 'bridge.ready', seat: 's1' }), ['went on to the next hand', null]);
  assert.deepEqual(say({ type: 'bridge.game-over', won: [NS] }), ['Game over: North–South won', null]);
  assert.deepEqual(say({ type: 'turn-timeout', seat: 's1' }), [null, null]);
});

test('a scored hand says the contract, how it went and every score, honours and the rubber included', () => {
  const scored = (r: HandResult, scores: object) => say({ type: 'bridge.hand-scored', result: r, scores })[0];
  assert.equal(scored(result(1, 's1', { bid: '4-H', doubled: 1 }, 11), { [NS]: 0, [EW]: 450 }), 'Hand 1: 4 hearts by Maya, made with 1 over: 11 tricks of the 10 needed. North–South 0; East–West plus 450, now 450');
  assert.equal(scored(result(2, 's0', { bid: '1-N', doubled: 2 }, 5), { [NS]: 0, [EW]: 750 }), 'Hand 2: 1 no trump doubled by You, 2 down: 5 tricks of the 7 needed. North–South 0; East–West plus 300, now 750');
  const rubber = result(3, 's0', { bid: '3-N', doubled: 1 }, 9, { points: { [NS]: 950, [EW]: 0 }, honours: [{ seat: 's2', points: 150 }], bonus: { side: NS, points: 700 } });
  assert.match(scored(rubber, { [NS]: 950, [EW]: 0 })!, /made: 9 tricks of the 9 needed\. Bot 2 held honours for 150\. North–South had 700 for the rubber\. North–South plus 950/);
  assert.equal(scored({ ...result(4, 's0', { bid: '1-C', doubled: 1 }, 7), contract: null, declarer: null, side: null, points: { [NS]: 0, [EW]: 0 } }, { [NS]: 0, [EW]: 0 }), 'Hand 4 scores nothing. North–South 0; East–West 0');
  // The last hand of a rubber nobody won may be passed out, and still end it.
  assert.equal(scored({ ...result(24, 's0', { bid: '1-C', doubled: 1 }, 7), contract: null, declarer: null, side: null, points: { [NS]: 300, [EW]: 0 }, bonus: { side: NS, points: 300 } }, { [NS]: 500, [EW]: 90 }), 'Hand 24 was passed out. North–South had 300 for the rubber. North–South plus 300, now 500; East–West 90');
});

test('the story picks the hands that scored most, and each player’s best', () => {
  const hands = [
    { r: result(1, 's0', { bid: '4-S', doubled: 1 }, 10), tricks: '0000022221113' },
    { r: result(2, 's1', { bid: '3-N', doubled: 2 }, 6), tricks: '0000222111333' },
    { r: result(3, 's3', { bid: '1-C', doubled: 1 }, 7), tricks: '1113333000222' },
  ];
  const log = hands.map(({ r, tricks }, i) => ({ seq: (i + 1) * 10, seat: 's0', events: [...[...tricks].map((n) => ({ type: 'bridge.trick-won', seat: `s${n}` })), { type: 'bridge.hand-scored', result: r }] }));
  const told = (teamScores: object, winners: string[]) => story({ seats: SEATS, log, outcome: { winners, teamScores } } as unknown as Frame) as GameStory;
  const s = told({ [NS]: 920, [EW]: 70 }, ['s0', 's2']);
  assert.equal(s.how, 'Scored 920, against 70');
  assert.deepEqual(s.turns.map((t) => t.text), ['{s0} played 4 spades in hand 1, made: 420 to North–South', '{s1} played 3 no trumps doubled in hand 2, 3 down: 500 to North–South', '{s3} played 1 club in hand 3, made: 70 to East–West']);
  assert.deepEqual([s.best.s0.text, s.best.s2.text, s.best.s3.text], ['Took 4 tricks to beat 3 no trumps doubled in hand 2', 'Took 3 tricks to beat 3 no trumps doubled in hand 2', 'Made 1 club in hand 3']);
  assert.equal(told({ [NS]: 300, [EW]: 300 }, SEATS).how, 'Level at 300 each');
  // A contract that is made counts for whoever made it, even when the other pair has more for its honours.
  const honours = result(1, 's0', { bid: '2-C', doubled: 1 }, 8, { points: { [NS]: 40, [EW]: 100 }, honours: [{ seat: 's1', points: 100 }] });
  const held = story({ seats: SEATS, log: [{ seq: 10, seat: 's0', events: [{ type: 'bridge.hand-scored', result: honours }] }], outcome: { winners: ['s1', 's3'], teamScores: { [NS]: 40, [EW]: 100 } } } as unknown as Frame) as GameStory;
  assert.deepEqual(held.turns.map((t) => t.text), ['{s0} played 2 clubs in hand 1, made: 40 to North–South']);
});

test('the story of a played match gives its end, and every hand it names went as it says', async () => {
  for (const seed of ['story-1', 'story-2', 'story-3']) {
    const { frame } = await finished(bridge as never, 4, seed);
    const s = (await story(frame)) as GameStory;
    assert.match(s.how, /^(Scored \d+, against \d+|Level at \d+ each)$/);
    for (const m of [...s.turns, ...Object.values(s.best)]) {
      const r = frame.log.find((e) => e.seq === m.seq)!.events.find((e) => e.type === 'bridge.hand-scored')!.result as HandResult;
      assert.match(m.text, new RegExp(`in hand ${r.hand}(,|$)`));
      if (/ down: |to beat/.test(m.text)) assert.ok(r.taken < Number(r.contract!.bid[0]) + 6, m.text);
      if (/^Made |, made/.test(m.text)) assert.ok(r.taken >= Number(r.contract!.bid[0]) + 6, m.text);
      const worth = m.text.match(/: (\d+) to /);
      if (worth) assert.equal(Number(worth[1]), Math.max(...Object.values(r.points)), m.text);
    }
  }
});
