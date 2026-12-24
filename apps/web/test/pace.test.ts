// The pause between bots' moves (ticket 127): each is seen before the next, and nothing waits once the player acts.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Frame, Settings } from '@boardgamecommons/core';
import { createPace } from '../src/pace.ts';

/** The table after `seq` moves, the last by `mover`, with `active` to move. */
const at = (seq: number, mover: string, active: string, extra: Partial<Frame> = {}): Frame => ({
  seq, seat: 'you', seats: ['you', 'a', 'b', 'c'], bots: ['a', 'b', 'c'], activeSeats: [active], view: null, legalMoves: [], outcome: null, canUndo: false,
  log: seq ? [{ seq, seat: mover, move: null, events: [] }] : [], ...extra,
} as unknown as Frame);

const ROUND = [at(1, 'you', 'a'), at(2, 'a', 'b'), at(3, 'b', 'c'), at(4, 'c', 'you')];

function table(opts: { watching?: boolean; speed?: Settings['motion'] } = {}) {
  const shown: (Frame | null)[] = [];
  const more: boolean[] = [];
  const state = { watching: opts.watching ?? true, speed: opts.speed ?? '1x' };
  const pace = createPace({ show: (f, m) => (shown.push(f), more.push(m)), watching: () => state.watching, speed: () => state.speed, skewMs: () => 0 });
  pace.replace(at(0, '', 'you'));
  return { pace, state, shown, more: () => more.at(-1), seq: () => shown.at(-1)?.seq };
}

let clock: { tick(ms: number): void };
beforeEach((t) => {
  (t as any).mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
  clock = (t as any).mock.timers;
});

test("your own move shows at once, then each bot's move after a pause", () => {
  const { pace, seq } = table();
  for (const f of ROUND) pace.add(f);
  assert.equal(seq(), 1);
  clock.tick(499);
  assert.equal(seq(), 1);
  for (const want of [2, 3, 4]) {
    clock.tick(want === 2 ? 1 : 500);
    assert.equal(seq(), want);
  }
});

test('catching up shows the newest table, and nothing arrives after it', () => {
  const { pace, shown, seq } = table();
  for (const f of ROUND) pace.add(f);
  pace.catchUp();
  assert.equal(seq(), 4);
  const count = shown.length;
  clock.tick(10_000);
  pace.catchUp();
  assert.equal(shown.length, count);
});

test('many bot moves together take no more than two seconds', () => {
  const { pace, seq } = table();
  pace.add(at(1, 'you', 'a'));
  for (let i = 2; i <= 12; i++) pace.add(at(i, 'a', i === 12 ? 'you' : 'a'));
  clock.tick(1000);
  assert.ok(seq()! > 1 && seq()! < 12);
  clock.tick(1001);
  assert.equal(seq(), 12);
});

test('nothing waits for a hidden page, an older game or motion turned off, and double speed halves the pause', () => {
  for (const opts of [{ watching: false }, { speed: 'off' as const }]) {
    const { pace, seq } = table(opts);
    for (const f of ROUND) pace.add(f);
    assert.equal(seq(), 4);
  }
  const { pace, seq } = table({ speed: '2x' });
  for (const f of ROUND) pace.add(f);
  clock.tick(250);
  assert.equal(seq(), 2);
});

test("nothing waits while the player could act, or for another person's move", () => {
  const { pace, seq } = table();
  pace.add(at(1, 'a', 'you'));
  pace.add(at(2, 'b', 'a'));
  assert.equal(seq(), 2, 'the player could have been acting');
  pace.add(at(3, 'c', 'b', { bots: ['a', 'b'] }));
  assert.equal(seq(), 3, 'c is a person');
});

test('a short turn clock keeps the pause to a twentieth of it', () => {
  const { pace, seq } = table();
  pace.add(ROUND[0]);
  pace.add(at(2, 'a', 'you', { turnDeadlineMs: 1_004_000 }));
  clock.tick(199);
  assert.equal(seq(), 1);
  clock.tick(1);
  assert.equal(seq(), 2);
});

test("a bot's last move is seen before the result, and a press shows the result at once", () => {
  const end = { outcome: { winners: ['a'] }, activeSeats: [] } as Partial<Frame>;
  for (const press of [false, true]) {
    const { pace, seq, more } = table();
    pace.add(ROUND[0]);
    pace.add(at(2, 'a', '', end));
    clock.tick(500);
    assert.equal(seq(), 2);
    assert.equal(more(), true);
    if (press) pace.catchUp();
    else clock.tick(500);
    assert.equal(more(), false);
  }
  const { pace, seq, more } = table();
  pace.add(at(1, 'you', '', end));
  assert.equal(seq(), 1);
  assert.equal(more(), false, "a player's own last move needs no pause");
});

test('a whole new table replaces what was waiting, and a leaving page stops it', () => {
  const { pace, shown, seq } = table();
  for (const f of ROUND) pace.add(f);
  pace.replace(at(9, 'a', 'you'));
  clock.tick(5000);
  assert.equal(seq(), 9);
  pace.replace(at(0, '', 'you'));
  for (const f of ROUND) pace.add(f);
  const count = shown.length;
  pace.stop();
  clock.tick(5000);
  assert.equal(shown.length, count);
});
