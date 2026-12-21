import { test } from 'node:test';
import assert from 'node:assert/strict';
import { describeEvent } from '../ui/events.ts';

const seatNames = { s0: 'You', s1: 'Bot 1' };

test('Hex describeEvent formats 1-based human coordinates, swaps, and wins', () => {
  assert.equal(describeEvent({ type: 'placed', seat: 's0', q: 4, r: 5 }, seatNames), 'placed at E6');
  assert.equal(describeEvent({ type: 'placed', seat: 's1', q: 0, r: 0 }, seatNames), 'placed at A1');
  assert.equal(describeEvent({ type: 'swapped', seat: 's1', fromQ: 4, fromR: 5, q: 5, r: 4 }, seatNames), 'swapped E6 to F5');
  assert.equal(describeEvent({ type: 'won', seat: 's0' }, seatNames), 'won the game');
  assert.equal(describeEvent({ type: 'turn-timeout', seat: 's0' }, seatNames), null);
});
