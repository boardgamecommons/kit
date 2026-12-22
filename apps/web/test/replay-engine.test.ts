// Deterministic replay engine tests: full Hearts match reconstruction, finalHash verification,
// checkpointed forward/backward scrubbing, and read-only Frame invariants.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hostOf, playBots, startMatch, stateHash } from '@boardgamecommons/core';
import hearts from '../../../packages/games/hearts/src/index.ts';
import { createReplayEngine, type ReplayPayload } from '../src/replay-engine.ts';

test('createReplayEngine reconstructs a full Hearts match, verifies finalHash, and scrubs forward and backward', async () => {
  const host = hostOf(hearts);
  const seats = ['s0', 's1', 's2', 's3'];
  const started = await startMatch(host, {
    version: 'hearts@0.1.0+test',
    seats,
    bots: [...seats],
    seed: 'replay-hearts-seed-1',
  });
  const finished = await playBots(host, started);
  const expectedHash = stateHash(finished.state);
  assert.ok(finished.log.length > 50, `expected >50 moves in a finished Hearts match, got ${finished.log.length}`);

  const payload: ReplayPayload = {
    version: finished.version,
    seats: finished.seats,
    bots: finished.bots,
    seed: finished.seed,
    log: finished.log,
    finalHash: expectedHash,
  };

  const engine = createReplayEngine(host, payload, {
    checkpointInterval: 10,
    seat: 's0',
    seatNames: { s0: 'Alex', s1: 'Maya', s2: 'Elena', s3: 'Liam' },
  });

  const summary = await engine.init();
  assert.equal(summary.totalMoves, finished.log.length);
  assert.equal(summary.finalHash, expectedHash);

  // Move 0: initial setup state, read-only.
  const f0 = await engine.frameAt(0);
  assert.equal(f0.seq, 0);
  assert.deepEqual(f0.legalMoves, []);
  assert.equal(f0.canUndo, false);
  assert.equal(f0.outcome, null);
  assert.equal(f0.seat, 's0');
  assert.equal(f0.seatNames?.s0, 'Alex');

  // Scrub forward to mid-game (non-checkpoint index).
  const midIdx = 27;
  const fMid = await engine.frameAt(midIdx);
  assert.equal(fMid.seq, finished.log[midIdx - 1].seq);
  assert.deepEqual(fMid.legalMoves, []);
  assert.equal(fMid.canUndo, false);

  // Scrub to final move and verify outcome is present while still read-only.
  const fEnd = await engine.frameAt(finished.log.length);
  assert.equal(fEnd.seq, finished.seq);
  assert.ok(fEnd.outcome, 'final replay frame should have outcome');
  assert.deepEqual(fEnd.legalMoves, []);
  assert.equal(fEnd.canUndo, false);

  // Scrub backward across checkpoints and verify exact equality with earlier mid-game frame.
  const fMidAgain = await engine.frameAt(midIdx);
  assert.deepEqual(fMidAgain.view, fMid.view);
  assert.equal(fMidAgain.seq, fMid.seq);

  // Scrub all the way back to move 0.
  const f0Again = await engine.frameAt(0);
  assert.deepEqual(f0Again.view, f0.view);
});

test('createReplayEngine rejects a mismatched finalHash', async () => {
  const host = hostOf(hearts);
  const seats = ['s0', 's1', 's2', 's3'];
  const started = await startMatch(host, {
    version: 'hearts@0.1.0+test',
    seats,
    bots: [...seats],
    seed: 'replay-hearts-seed-2',
  });
  const finished = await playBots(host, started);

  const engine = createReplayEngine(host, {
    version: finished.version,
    seats: finished.seats,
    bots: finished.bots,
    seed: finished.seed,
    log: finished.log,
    finalHash: '0'.repeat(64),
  });

  await assert.rejects(() => engine.init(), /Replay verification failed/);
});
