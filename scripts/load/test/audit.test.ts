// The load run's own checks, against what they must catch: a run that finds nothing has to mean something.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Frame, LogEntry } from '@boardgamecommons/core';
import { HandAudit, lostMoves, strangeMoves } from '../audit.ts';

const entry = (seq: number, seat: string, clientMoveId?: string) => ({ seq, seat, clientMoveId, events: [], move: null, reveal: false }) as LogEntry;
const sent = (id: string, seat = 's0') => ({ id, seat, fromSeq: 0 });

test('a move must be in the log once, under the seat that sent it', () => {
  assert.deepEqual(lostMoves([sent('a')], [entry(1, 's0', 'a'), entry(2, 's1')]), []);
  assert.match(lostMoves([sent('a')], [entry(1, 's0', 'b')])[0], /in the log 0 times/);
  assert.match(lostMoves([sent('a')], [entry(1, 's0', 'a'), entry(2, 's0', 'a')])[0], /in the log 2 times/);
  assert.match(lostMoves([sent('a')], [entry(1, 's1', 'a')])[0], /logged as s1's/);
});

test('a move nobody sent is found, and a bot may move', () => {
  assert.deepEqual(strangeMoves([sent('a')], ['s0'], [entry(1, 's0', 'a'), entry(2, 's3')]), []);
  assert.match(strangeMoves([sent('a')], ['s0'], [entry(1, 's0', 'a'), entry(2, 's0')])[0], /never sent the move at seq 2/);
});

const frame = (seat: string | null, seq: number, hand: string[], more: { trick?: string[]; handNo?: number; events?: object[] } = {}) =>
  ({ seq, seat, legalMoves: [], log: more.events ? [{ seq, seat: 's0', events: more.events }] : [], view: { hand, handNo: more.handNo ?? 0, trick: more.trick ?? [] } }) as unknown as Frame;
function audit(...frames: Frame[]) {
  const a = new HandAudit(new Map([['s0', 'token-of-s0'], ['s1', 'token-of-s1']]));
  for (const f of frames) a.heard(f.seat, JSON.stringify(f), f);
  return a;
}

test('hands that stay apart pass, and were compared', () => {
  const a = audit(frame('s0', 1, ['2C'], { trick: ['KH'] }), frame('s1', 1, ['3C'], { trick: ['KH'] }), frame(null, 1, [], { trick: ['KH'] }));
  assert.deepEqual(a.finish(), []);
  assert.equal(a.compared, 4);
});

test("another seat's card in a view is a leak, to a player or a spectator", () => {
  assert.deepEqual(audit(frame('s0', 1, ['2C']), frame('s1', 1, ['3C'], { trick: ['2C'] })).finish(), ["s1 was shown s0's 2C at seq 1"]);
  assert.deepEqual(audit(frame('s0', 1, ['2C']), frame(null, 1, [], { trick: ['2C'] })).finish(), ["a spectator was shown s0's 2C at seq 1"]);
});

test('a public event that names a held card is a leak, unless the cards were dealt again', () => {
  const events = [{ type: 'played', card: '2C' }];
  const before = frame('s1', 1, ['3C']);
  assert.match(audit(before, frame('s0', 2, ['2C']), frame('s1', 2, ['3C'], { events })).finish()[0], /the log told s1 of s0's 2C at seq 2/);
  assert.deepEqual(audit(before, frame('s0', 2, ['2C'], { handNo: 1 }), frame('s1', 2, ['3C'], { handNo: 1, events })).finish(), []);
});

test("a private event, another seat's frame and a seat token are leaks", () => {
  assert.match(audit(frame('s1', 1, [], { events: [{ type: 'passed', visibleTo: ['s0'] }] })).finish()[0], /private event/);
  const wrong = new HandAudit(new Map([['s0', 'token-of-s0']]));
  wrong.heard('s1', 'token-of-s0', frame('s0', 1, []));
  assert.equal(wrong.found.length, 2);
});
