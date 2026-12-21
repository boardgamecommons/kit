import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSeatNames, formatSeat, type SeatFrame } from '../src/seat.ts';

test('formatSeat resolves You, player nicknames, Bot N, custom bot names, and Open seat', () => {
  const frame: SeatFrame = {
    seat: 's0',
    seats: ['s0', 's1', 's2', 's3'],
    bots: ['s2'],
    seatNames: { s0: 'Alex', s1: 'Maya' },
  };
  assert.equal(formatSeat(frame, 's0'), 'You');
  assert.equal(formatSeat(frame, 's1'), 'Maya');
  assert.equal(formatSeat(frame, 's2'), 'Bot 1');
  assert.equal(formatSeat(frame, 's3'), 'Open seat');
});

test('formatSeat supports multiple bots, custom bot names, and spectator frames', () => {
  const frame: SeatFrame = {
    seat: null,
    seats: ['s0', 's1', 's2', 's3'],
    bots: ['s1', 's2'],
    seatNames: { s0: 'Alex', s2: 'Clockwork' },
  };
  assert.equal(formatSeat(frame, 's0'), 'Alex');
  assert.equal(formatSeat(frame, 's1'), 'Bot 1');
  assert.equal(formatSeat(frame, 's2'), 'Clockwork');
  assert.equal(formatSeat(frame, 's3'), 'Open seat');
});

test('buildSeatNames maps every seat without exposing raw seat IDs', () => {
  const names = buildSeatNames({
    seat: 's0',
    seats: ['s0', 's1', 's2', 's3'],
    bots: ['s1', 's2'],
    seatNames: { s0: 'Alex', s3: 'Leo' },
  });
  assert.deepEqual(names, { s0: 'You', s1: 'Bot 1', s2: 'Bot 2', s3: 'Leo' });
  for (const label of Object.values(names)) assert.doesNotMatch(label, /^s\d+$/);
});
