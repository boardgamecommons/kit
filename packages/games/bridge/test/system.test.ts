// The bidding system: what the bots bid with well-known hands, and what a player is told a call means.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRng } from '@boardgamecommons/core';
import { bidding, playingCards } from '@boardgamecommons/tabletop';
import { BIDS } from '../src/score.ts';
import { shapeOf } from '../src/shape.ts';
import { choose, listen, words } from '../src/system.ts';

/** `AK32 Q54 K87 J62`: spades, hearts, diamonds, clubs. */
const hand = (text: string) => text.split(' ').flatMap((ranks, s) => (ranks === '-' ? [] : [...ranks].map((r) => (r === 'T' ? '10' : r) + 'SHDC'[s])));
const bids = (text: string, ...calls: string[]) => {
  const cards = hand(text);
  assert.equal(cards.length, 13, text);
  return choose(calls, shapeOf(cards));
};

test('points and lengths are counted as everyone counts them', () => {
  const s = shapeOf(hand('AK32 Q54 KJ87 62'));
  assert.deepEqual([s.hcp, s.len, s.aces], [13, [2, 4, 3, 4], 1]);
});

test('openings: five-card majors, a strong no trump, weak twos and threes, and two clubs for the strongest', () => {
  assert.equal(bids('AQ3 KJ4 KQ82 J62'), '1-N');
  assert.equal(bids('AQ432 K4 KQ82 62'), '1-S');
  assert.equal(bids('AQ43 K542 KQ2 62'), '1-D');
  assert.equal(bids('AQ43 K542 Q2 K62'), '1-C');
  assert.equal(bids('4 KQT942 832 Q62'), '2-H');
  assert.equal(bids('4 KQT9432 83 962'), '3-H');
  assert.equal(bids('AKQ3 KJ4 AQ2 K62'), '2-C');
  assert.equal(bids('AKQ AJ4 KQ82 J62'), '2-N');
  assert.equal(bids('Q432 K54 Q82 J62'), 'pass');
});

test('answers: a raise with three, the longest suit, Stayman, and game with enough for it', () => {
  assert.equal(bids('432 K54 QJ82 J62', '1-H', 'pass'), '2-H');
  assert.equal(bids('A2 KQ54 QJ82 962', '1-H', 'pass'), '4-H');
  assert.equal(bids('KQ32 54 QJ82 962', '1-D', 'pass'), '1-S');
  assert.equal(bids('KQ32 K54 82 J962', '1-N', 'pass'), '2-C');
  assert.equal(bids('K32 K54 A982 J96', '1-N', 'pass'), '3-N');
  assert.equal(bids('Q2 54 A982 J9632', '1-N', 'pass'), 'pass');
  assert.equal(bids('KQJ5 32 KQ4 A982', '1-N', 'pass', '2-C', 'pass'), '2-S');
});

test('in between: a suit of five, a takeout double, and a no trump that stops theirs', () => {
  assert.equal(bids('AQJ32 54 K82 J62', '1-H'), '1-S');
  assert.equal(bids('KQ32 5 KJ82 A962', '1-H'), 'double');
  assert.equal(bids('A32 KQ5 KJ82 A96', '1-H'), '1-N');
  assert.equal(bids('K9632 4 J82 9632', '1-H', 'double', 'pass'), '1-S');
});

test('a slam asks for aces first, and stops when two are missing', () => {
  const start = ['1-S', 'pass', '3-S', 'pass'];
  assert.equal(bids('AKQ752 2 KQJ5 AK', ...start), '4-N');
  assert.equal(bids('J983 KQ5 A42 Q83', ...start, '4-N', 'pass'), '5-D');
  assert.match(bids('AKQ752 2 KQJ5 AK', ...start, '4-N', 'pass', '5-D', 'pass'), /^6-S$/);
  assert.equal(bids('AKQ752 K KQJ5 KQ', ...start, '4-N', 'pass', '5-D', 'pass'), '5-S');
});

const said = (...calls: string[]) => words(listen(calls).said.at(-1)!);
test('a player is told what each call means, in plain words', () => {
  assert.equal(said('1-N'), '15 to 17 points, balanced');
  assert.match(said('1-S'), /^12 to 21 points.*5 or more spades/);
  assert.match(said('1-N', 'pass', '2-C'), /Stayman/);
  assert.match(said('2-C'), /^Strong, whatever the clubs/);
  assert.match(said('1-H', 'double'), /For the other suits/);
});

test('any auction the rules allow has a meaning for every call, and a next call that is legal', () => {
  const seats = ['s0', 's1', 's2', 's3'];
  const rules = { bids: BIDS, sides: { s0: 'a', s1: 'b', s2: 'a', s3: 'b' } };
  let calls = 0;
  for (let n = 0; n < 400; n++) {
    const rng = createRng(`any:${n}`);
    const pack = rng.shuffle([...playingCards.ids]);
    const made: { seat: string; call: string }[] = [];
    for (let turn; (turn = bidding.turn(seats, 's0', made, rules)) !== null; ) {
      const legal = bidding.legal(seats, 's0', made, rules, turn);
      const at = seats.indexOf(turn);
      const chosen = choose(made.map((m) => m.call), shapeOf(pack.slice(at * 13, at * 13 + 13)));
      assert.ok(legal.includes(chosen), `${made.map((m) => m.call)}: ${chosen}`);
      // Mostly calls nobody would make, so that the system meets auctions it has no answer for.
      made.push({ seat: turn, call: rng.int(3) ? (rng.int(3) ? 'pass' : legal[rng.int(Math.min(12, legal.length))]) : chosen });
      calls++;
    }
    for (const m of listen(made.map((x) => x.call)).said) {
      const text = words(m);
      assert.ok(text.length > 3 && text.length < 110 && !/undefined|NaN/.test(text), `${m.call}: ${text}`);
      assert.ok(m.lo <= m.hi, `${m.call}: ${m.lo} to ${m.hi}`);
    }
  }
  assert.ok(calls > 3000, `only ${calls} calls`);
});
