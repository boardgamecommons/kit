import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRng } from '@boardgamecommons/core';
import { playingCards, tricks } from '../src/index.ts';

const SEATS = ['s0', 's1', 's2', 's3'];
const spades = { ...playingCards, trump: 'S' };

test('playingCards has 52 cards, each with one number, name and place', () => {
  const { ids, number, at, name, suit, rank, compare } = playingCards;
  assert.equal(new Set(ids).size, 52);
  ids.forEach((c, i) => assert.deepEqual([number(c), at(i)], [i, c]));
  assert.equal(name('10H'), 'the ten of hearts');
  assert.equal(name('QS'), 'the queen of spades');
  assert.deepEqual([suit('10D'), rank('10D'), rank('2C'), rank('AS')], ['D', 8, 0, 12]);
  assert.deepEqual(['AS', '10H', '2C', '9H', 'KC'].sort(compare), ['2C', 'KC', 'AS', '9H', '10H']);
  assert.deepEqual(playingCards.masks([number('2C'), number('3C'), number('AH')]), [3, 0, 0, 1 << 12]);
});

test('a trick goes to the highest card of the suit led, or to the highest trump', () => {
  assert.equal(tricks.winner(['9C', 'AD', 'KC', '2C'], playingCards), 2);
  assert.equal(tricks.winner(['9C', '2S', 'AC', '10C'], playingCards), 2, 'no trumps');
  assert.equal(tricks.winner(['9C', '2S', 'AC', '10C'], spades), 1);
  assert.equal(tricks.winner(['9C', '2S', '3S', 'AC'], spades), 2);
  assert.equal(tricks.winner(['2S', 'AH', 'AC', 'AD'], spades), 0);
});

test('turns pass to the left from whoever led, and only a hand with the suit led must follow', () => {
  assert.deepEqual([0, 1, 2, 3].map((n) => tricks.turn(SEATS, 's2', n)), ['s2', 's3', 's0', 's1']);
  assert.deepEqual(tricks.plays(SEATS, 's3', ['2C', '3C']), [{ seat: 's3', card: '2C' }, { seat: 's0', card: '3C' }]);
  assert.equal(tricks.mustFollow(['2C', 'AH'], ['9H'], playingCards), 'H');
  assert.equal(tricks.mustFollow(['2C', 'AH'], ['9D', '2H'], playingCards), null);
  assert.equal(tricks.mustFollow(['2C', 'AH'], [], playingCards), null);
});

test('finished tricks say who played what, from the piles alone', () => {
  const won: Record<string, string[]> = { s0: [], s1: ['9C', '2S', 'AC', '10C'], s2: [], s3: ['2D', '3D', '4D', '5D', 'KH', '2H', 'AH', '3H'] };
  assert.deepEqual(tricks.finished(SEATS, (s) => won[s], spades), [
    tricks.plays(SEATS, 's0', won.s1),
    tricks.plays(SEATS, 's0', won.s3.slice(0, 4)),
    tricks.plays(SEATS, 's1', won.s3.slice(4)),
  ]);
});

test('dealUnseen fills every seat, keeps to what a seat may hold, and always comes back with a deal', () => {
  const cards = playingCards.ids.slice(0, 30);
  for (let i = 0; i < 200; i++) {
    const hands = tricks.dealUnseen(cards, [0, 10, 12, 8], (seat, c) => !(seat === 1 && playingCards.suit(c) === 'C'), createRng(`deal:${i}`));
    assert.deepEqual(hands.map((h) => h.length), [0, 10, 12, 8]);
    assert.deepEqual(hands.flat().sort(), [...cards].sort());
    assert.ok(hands[1].every((c) => playingCards.suit(c) !== 'C'));
  }
  const forced = tricks.dealUnseen(['2C', '3C'], [1, 1], () => false, createRng('none'));
  assert.deepEqual(forced.map((h) => h.length), [1, 1]);
});
