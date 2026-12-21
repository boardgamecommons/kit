// Unit tests for seat-setup and invite-availability helpers in apps/web/src/seats.ts.
// Browser E2E coverage for Landing's per-seat toggles and Invite lives in apps/web/test/landing-seats.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clampBotCount, inviteAvailability, landingSeatSummary, seatPreviewEntries, trailingBotIndices } from '../src/seats.ts';

test('seat helpers clamp bot count, compute trailing indices, and format summaries', () => {
  assert.equal(clampBotCount(4, 0), 0);
  assert.equal(clampBotCount(4, 2), 2);
  assert.equal(clampBotCount(4, 5), 3, 'never leaves seat s0 as a bot');
  assert.equal(clampBotCount(1, 2), 0, 'solo game clamps to 0 bots');
  assert.equal(clampBotCount(2, -1), 0);

  assert.deepEqual(trailingBotIndices(4, 0), []);
  assert.deepEqual(trailingBotIndices(4, 1), [3]);
  assert.deepEqual(trailingBotIndices(4, 2), [2, 3]);
  assert.deepEqual(trailingBotIndices(4, 3), [1, 2, 3]);
  assert.deepEqual(trailingBotIndices(1, 0), []);

  assert.equal(landingSeatSummary(4, 0), '3 open seats will wait for invited friends. Share the link from the table.');
  assert.equal(landingSeatSummary(2, 0), '1 open seat will wait for invited friends. Share the link from the table.');
  assert.equal(landingSeatSummary(4, 3), '3 bots will fill the remaining seats when the table starts.');
  assert.equal(landingSeatSummary(4, 2), '1 open seat for friends and 2 bots will fill the table.');
  assert.equal(landingSeatSummary(1, 0), 'Solo table with 1 seat for you.');

  const preview = seatPreviewEntries(4, 2, 'Alex');
  assert.deepEqual(
    preview.map((p) => p.label),
    ['Seat 1: Alex (Host)', 'Seat 2: Open for friend', 'Seat 3: Bot', 'Seat 4: Bot'],
  );

  assert.deepEqual(inviteAvailability(null), {
    loading: true,
    openSeats: 0,
    canInvite: false,
    message: 'Checking open seats…',
  });
  assert.deepEqual(
    inviteAvailability([
      { seat: 's0', bot: false, nickname: 'Alex' },
      { seat: 's1', bot: false, nickname: null },
      { seat: 's2', bot: true, nickname: null },
    ]),
    {
      loading: false,
      openSeats: 1,
      canInvite: true,
      message: '1 open seat waiting for a friend.',
    },
  );
  assert.deepEqual(
    inviteAvailability([
      { seat: 's0', bot: false, nickname: 'Alex' },
      { seat: 's1', bot: true, nickname: null },
      { seat: 's2', bot: true, nickname: null },
    ]),
    {
      loading: false,
      openSeats: 0,
      canInvite: false,
      message: 'All other seats belong to bots. No open friend seats remain.',
    },
  );
  assert.deepEqual(
    inviteAvailability([
      { seat: 's0', bot: false, nickname: 'Alex' },
      { seat: 's1', bot: false, nickname: 'Sam' },
    ]),
    {
      loading: false,
      openSeats: 0,
      canInvite: false,
      message: 'Every seat at this table is taken. No open friend seats remain.',
    },
  );
});
