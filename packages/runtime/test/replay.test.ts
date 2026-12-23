// Unit tests for server-side lazily-checkpointed replay reconstruction inside MatchRoom.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, hostOf, playBots, startMatch, stateHash } from '@boardgamecommons/core';
import hearts from '../../games/hearts/src/index.ts';
import { createRoomReplay } from '@boardgamecommons/core/room';

test('createRoomReplay reconstructs deterministic read-only frames at any move index with lazy checkpoints', async () => {
  const host = hostOf(hearts);
  const seats = ['s0', 's1', 's2', 's3'];
  const start = await startMatch(host, {
    version: 'hearts@1.0.0+test',
    seats,
    bots: seats,
    seed: 'room-replay-test-seed-1',
  });
  const finished = await playBots(host, start);
  assert.ok(finished.log.length > 40, `expected >40 moves in a Hearts match, got ${finished.log.length}`);

  const replay = createRoomReplay(finished, { s0: 'Alice', s1: 'Bob' }, { checkpointInterval: 10 });
  assert.equal(replay.totalMoves, finished.log.length);

  // Move 0: initial setup, empty log, read-only.
  const f0 = await replay.frameAt(host, 0, null);
  assert.equal(f0.moveIndex, 0);
  assert.equal(f0.totalMoves, finished.log.length);
  assert.equal(f0.frame.seq, 0);
  assert.equal(f0.frame.log.length, 0);
  assert.deepEqual(f0.frame.legalMoves, []);
  assert.equal(f0.frame.canUndo, false);
  assert.equal(f0.frame.outcome, null);
  assert.deepEqual(f0.frame.seatNames, { s0: 'Alice', s1: 'Bob' });

  // Jump forward past several checkpoints, then step backward, then jump to end.
  const f25 = await replay.frameAt(host, 25, 's0');
  assert.equal(f25.moveIndex, 25);
  assert.equal(f25.frame.seq, finished.log[24].seq);
  assert.equal(f25.frame.log.length, 25);
  assert.equal(f25.frame.seat, 's0');
  assert.deepEqual(f25.frame.legalMoves, []);
  assert.equal(f25.frame.canUndo, false);

  const f14 = await replay.frameAt(host, 14, 's0');
  assert.equal(f14.moveIndex, 14);
  assert.equal(f14.frame.seq, finished.log[13].seq);
  assert.equal(f14.frame.log.length, 14);

  const fEnd = await replay.frameAt(host, finished.log.length, null);
  assert.equal(fEnd.moveIndex, finished.log.length);
  assert.equal(fEnd.frame.seq, finished.seq);
  assert.equal(fEnd.frame.log.length, finished.log.length);
  assert.ok(fEnd.frame.outcome !== null, 'final replay frame should include outcome');
  assert.deepEqual(fEnd.frame.legalMoves, []);
  assert.equal(fEnd.frame.canUndo, false);

  // Clamping out-of-range indices.
  const fClamped = await replay.frameAt(host, finished.log.length + 50, null);
  assert.equal(fClamped.moveIndex, finished.log.length);
  assert.equal(stateHash(fClamped.frame.view), stateHash(fEnd.frame.view));
});

test('createRoomReplay sets the table up with the options it was played with', async () => {
  const host = hostOf(hearts);
  const seats = ['s0', 's1', 's2', 's3'];
  const start = await startMatch(host, { version: 'hearts@1.1.0+options', seats, bots: seats, seed: 'room-replay-options-seed', options: { passing: false, moon: 'others' } });
  const finished = await playBots(host, start);
  const first = await createRoomReplay(finished).frameAt(host, 0, null);
  assert.equal((first.frame.view as any).phase, 'play', 'with passing off the first hand is played as dealt');
  assert.deepEqual(first.frame.view, (await host.view(start.state, null)).view);
});

test('createRoomReplay handles abandon entries cleanly', async () => {
  const host = hostOf(hearts);
  const seats = ['s0', 's1', 's2', 's3'];
  let rec = await startMatch(host, {
    version: 'hearts@1.0.0+abandon',
    seats,
    bots: ['s1', 's2', 's3'],
    seed: 'room-replay-abandon-seed',
  });
  rec = await playBots(host, rec);
  const abandoned = await act(host, rec, 's0', { kind: 'abandon' });
  assert.equal(abandoned.ok, true);
  const finished = await playBots(host, abandoned.rec);
  const abandonIdx = finished.log.findIndex((e) => e.kind === 'abandon');
  assert.ok(abandonIdx >= 0, 'expected abandon entry in log');

  const replay = createRoomReplay(finished, undefined, { checkpointInterval: 5 });
  const afterAbandon = await replay.frameAt(host, abandonIdx + 1, null);
  assert.equal(afterAbandon.frame.seq, finished.log[abandonIdx].seq);
  assert.deepEqual(afterAbandon.frame.legalMoves, []);
  assert.equal(afterAbandon.frame.canUndo, false);
});
