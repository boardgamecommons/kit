// Unit tests for synced turn countdown, clock skew compensation, formatting, low-time thresholds, and alerts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  TURN_TIMER_PRESETS,
  computeSkewMs,
  formatCountdown,
  isLowTime,
  notifyTurn,
  playTurnChime,
  remainingTurnMs,
} from '../src/turn-clock.ts';

test('TURN_TIMER_PRESETS includes No timer through 3 days', () => {
  assert.deepEqual(
    TURN_TIMER_PRESETS.map((p) => p.label),
    ['No timer', '30 seconds', '1 minute', '2 minutes', '5 minutes', '24 hours', '3 days'],
  );
  assert.deepEqual(
    TURN_TIMER_PRESETS.map((p) => p.seconds),
    [undefined, 30, 60, 120, 300, 86_400, 259_200],
  );
});

test('two devices with skewed system clocks agree on remaining time within 1 second', () => {
  const serverNow = 1_700_000_000_000;
  const deadline = serverNow + 90_000; // 90 seconds remaining on server

  // Device A is 45 seconds ahead of server; Device B is 2 minutes behind server.
  const deviceANow = serverNow + 45_000;
  const deviceBNow = serverNow - 120_000;

  const skewA = computeSkewMs(serverNow, deviceANow);
  const skewB = computeSkewMs(serverNow, deviceBNow);

  // 10 seconds later on both devices:
  const remA = remainingTurnMs(deadline, deviceANow + 10_000, skewA);
  const remB = remainingTurnMs(deadline, deviceBNow + 10_000, skewB);

  assert.equal(remA, 80_000);
  assert.equal(remB, 80_000);
  assert.equal(Math.abs(remA - remB), 0);
  assert.equal(remainingTurnMs(deadline, deviceANow + 120_000, skewA), 0, 'clamps at zero');
});

test('formatCountdown shows M:SS for real-time and Hh MMm for multi-hour games', () => {
  assert.equal(formatCountdown(0), '0:00');
  assert.equal(formatCountdown(250), '0:01');
  assert.equal(formatCountdown(14_000), '0:14');
  assert.equal(formatCountdown(120_000), '2:00');
  assert.equal(formatCountdown(3_599_000), '59:59');
  assert.equal(formatCountdown(3_600_000), '1h 00m');
  assert.equal(formatCountdown(86_400_000), '24h 00m');
  assert.equal(formatCountdown(259_140_000), '71h 59m');
});

test('isLowTime triggers below 25% of turnSeconds or at/below 15 seconds', () => {
  assert.equal(isLowTime(15_000, 120), true);
  assert.equal(isLowTime(30_000, 120), true, '25% of 120s is 30s');
  assert.equal(isLowTime(31_000, 120), false);
  assert.equal(isLowTime(15_000, 30), true, '15s floor overrides 25% of 30s (7.5s)');
  assert.equal(isLowTime(16_000, 30), false);
  assert.equal(isLowTime(14_000, null), true);
  assert.equal(isLowTime(20_000, null), false);
});

test('playTurnChime respects muted, turnSound, and zero volume', () => {
  assert.equal(playTurnChime({ text: 100, motion: '1x', muted: true, turnSound: true, volume: 0.8 }), false);
  assert.equal(playTurnChime({ text: 100, motion: '1x', muted: false, turnSound: false, volume: 0.8 }), false);
  assert.equal(playTurnChime({ text: 100, motion: '1x', muted: false, turnSound: true, volume: 0 }), false);
});

test('notifyTurn only fires when enabled, tab is hidden, and permission is granted', () => {
  const prevDoc = (globalThis as any).document;
  const prevNotif = (globalThis as any).Notification;
  const fired: { title: string; opts: any }[] = [];
  class FakeNotification {
    static permission = 'granted';
    onclick: (() => void) | null = null;
    constructor(title: string, opts: any) {
      fired.push({ title, opts });
    }
    close() {}
  }
  try {
    (globalThis as any).Notification = FakeNotification;
    (globalThis as any).document = { hidden: false };
    assert.equal(notifyTurn('abcdef1234', 'hearts', { text: 100, motion: '1x', notifications: true }), false, 'suppressed when tab is visible');

    (globalThis as any).document = { hidden: true };
    assert.equal(notifyTurn('abcdef1234', 'hearts', { text: 100, motion: '1x', notifications: false }), false, 'suppressed when setting is off');

    FakeNotification.permission = 'default';
    assert.equal(notifyTurn('abcdef1234', 'hearts', { text: 100, motion: '1x', notifications: true }), false, 'suppressed without permission');

    FakeNotification.permission = 'granted';
    assert.equal(notifyTurn('abcdef1234', 'hearts', { text: 100, motion: '1x', notifications: true }), true, 'fires when hidden + granted + enabled');
    assert.equal(fired.length, 1);
    assert.match(fired[0].title, /Your turn/);
    assert.equal(fired[0].opts.tag, 'bgc-table-abcdef1234');
  } finally {
    (globalThis as any).document = prevDoc;
    (globalThis as any).Notification = prevNotif;
  }
});
