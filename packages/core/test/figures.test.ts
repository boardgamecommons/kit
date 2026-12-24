import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FIGURE_IDS, figureOf, isFigureId } from '../src/index.ts';

const seats = Array.from({ length: 8 }, (_, i) => `s${i}`);

test('a seat with no choice gets the figure of its place, so nobody has to pick one', () => {
  assert.deepEqual(seats.map((s) => figureOf(seats, s)), FIGURE_IDS.slice(0, 8), 'a full table has no two alike');
  const crowd = Array.from({ length: FIGURE_IDS.length + 1 }, (_, i) => `s${i}`);
  assert.equal(figureOf(crowd, crowd.at(-1)!), FIGURE_IDS[0], 'a table larger than the set starts again');
  assert.equal(figureOf(seats, 'gone'), FIGURE_IDS[0], 'a seat this table does not have still draws something');
});

test('a player’s own choice wins, and one this Kit does not know is passed over', () => {
  assert.equal(figureOf(seats, 's0', { s0: 'vigil' }), 'vigil');
  assert.equal(figureOf(seats, 's1', { s0: 'vigil' }), FIGURE_IDS[1], 'another seat’s choice changes nothing here');
  for (const odd of ['from-a-later-kit', '', 'constructor']) assert.equal(figureOf(seats, 's1', { s1: odd }), FIGURE_IDS[1]);
});

test('isFigureId takes only ids in the set', () => {
  assert.ok(FIGURE_IDS.every(isFigureId));
  for (const odd of [undefined, null, 0, 'PENNY', ['penny'], '__proto__']) assert.equal(isFigureId(odd), false);
});
