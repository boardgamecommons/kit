import { test } from 'node:test';
import assert from 'node:assert/strict';
import { carried, hold } from '../src/held.ts';

const legal = ['rock', 'paper', 'scissors'];
const at = (seq: number, pending: string | null = null, legalMoves = legal, seat = 's0') => ({ frame: { seq, seat, legalMoves }, pending });
const rock = hold(at(4, 'rock'), 'round 1');

test('a rival choosing leaves your unconfirmed choice waiting', () => {
  assert.equal(carried(rock, at(5), 'round 1'), 'rock');
});

test('a new round with the same moves starts empty, even when frames in between were missed', () => {
  assert.equal(carried(rock, at(5), 'round 2'), null);
  assert.equal(carried(rock, at(40), 'round 9'), null);
});

test('it lapses when taken back, when no longer legal, for another seat, and in a game that names no decision', () => {
  assert.equal(carried(rock, at(4), 'round 1'), null, 'taken back');
  assert.equal(carried(rock, at(5, null, []), 'round 1'), null, 'the game is over, or it is not your turn');
  assert.equal(carried(rock, at(5, null, legal, 's1'), 'round 1'), null, 'another seat');
  assert.equal(carried(hold(at(4, 'rock'), undefined), at(5), undefined), null, 'no decision named');
});
