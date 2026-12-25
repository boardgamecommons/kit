// Client frame-delta merging, unacked move clearing, and gap recovery tests.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Frame } from '@boardgamecommons/core';
import { mergeFrameMessage, mergeSpectatorFrame, shouldAckMove } from '../src/frame-sync.ts';
import { inlineToolAriaLabel } from '../src/tool-label.ts';

function makeFrame(seq: number, log: Frame['log'], seat: string | null = 's0'): Frame {
  return {
    seq,
    version: 'race@0.1.0+test',
    seat,
    seats: ['s0', 's1'],
    bots: [],
    activeSeats: ['s0'],
    view: { seq },
    legalMoves: [],
    log,
    canUndo: seq > 0,
    outcome: null,
  };
}

test('mergeFrameMessage appends matching deltas in order and resets on full snapshots', () => {
  const f0 = makeFrame(0, []);
  const r0 = mergeFrameMessage(null, { t: 'frame', frame: f0 });
  assert.equal(r0.resync, false);
  assert.deepEqual(r0.frame, f0);

  const e1 = { seq: 1, seat: 's0', events: [{ type: 'stepped', seat: 's0' }] };
  const f1Delta = makeFrame(1, [e1]);
  const r1 = mergeFrameMessage(r0.frame, { t: 'frame', frame: f1Delta, logFromSeq: 0 });
  assert.equal(r1.resync, false);
  assert.equal(r1.frame?.seq, 1);
  assert.deepEqual(r1.frame?.log, [e1]);

  const e2 = { seq: 2, seat: 's1', events: [{ type: 'stepped', seat: 's1' }] };
  const f2Delta = makeFrame(2, [e2]);
  const r2 = mergeFrameMessage(r1.frame, { t: 'frame', frame: f2Delta, logFromSeq: 1 });
  assert.equal(r2.resync, false);
  assert.equal(r2.frame?.seq, 2);
  assert.deepEqual(r2.frame?.log, [e1, e2]);

  // Full snapshot (e.g. after undo or sync) replaces the log completely.
  const undoSnapshot = makeFrame(1, [e1]);
  const rUndo = mergeFrameMessage(r2.frame, { t: 'frame', frame: undoSnapshot });
  assert.equal(rUndo.resync, false);
  assert.equal(rUndo.frame?.seq, 1);
  assert.deepEqual(rUndo.frame?.log, [e1]);
});

test('mergeFrameMessage requests sync when logFromSeq does not match local frame.seq', () => {
  const e1 = { seq: 1, seat: 's0', events: [{ type: 'stepped' }] };
  const current = makeFrame(1, [e1]);
  const e3 = { seq: 3, seat: 's0', events: [{ type: 'stepped' }] };
  const gapDelta = makeFrame(3, [e3]);

  const res = mergeFrameMessage(current, { t: 'frame', frame: gapDelta, logFromSeq: 2 });
  assert.equal(res.resync, true);
  assert.equal(res.frame, current, 'local frame is preserved until sync snapshot arrives');

  const noBase = mergeFrameMessage(null, { t: 'frame', frame: gapDelta, logFromSeq: 2 });
  assert.equal(noBase.resync, true);
  assert.equal(noBase.frame, null);
});

test('shouldAckMove clears unacked move on delta frames in O(1)', () => {
  const e2 = { seq: 2, seat: 's0', events: [{ type: 'stepped' }] };
  const e3 = { seq: 3, seat: 's1', events: [{ type: 'stepped' }] };

  assert.equal(shouldAckMove({ seq: 1 }, makeFrame(2, [e2], 's0')), true);
  assert.equal(shouldAckMove({ seq: 2 }, makeFrame(3, [e3], 's0')), false, 'other seat move does not ack ours');
  assert.equal(shouldAckMove({ seq: 2 }, makeFrame(2, [e2], 's0')), false, 'entry at or before unacked.seq does not ack');
  assert.equal(shouldAckMove(null, makeFrame(2, [e2], 's0')), false);
  // An answer to a question (Game.asking) is taken before the match moves on, and closes with the others' under no one's name.
  assert.equal(shouldAckMove({ seq: 2 }, { ...makeFrame(2, [e2], 's0'), answered: true }), true);
  assert.equal(shouldAckMove({ seq: 1 }, makeFrame(2, [{ seq: 2, seat: '', events: [], mine: true }], 's0')), true);
  assert.equal(shouldAckMove({ seq: 1 }, makeFrame(2, [{ seq: 2, seat: '', events: [] }], 's0')), false);
});

test('mergeSpectatorFrame handles deltas, unchanged polls, undo snapshots, and sequence mismatches', () => {
  const e1 = { seq: 1, seat: 's0', events: [{ type: 'stepped' }] };
  const e2 = { seq: 2, seat: 's1', events: [{ type: 'stepped' }] };

  const initial = makeFrame(1, [e1], null);
  const rInit = mergeSpectatorFrame(null, initial, null);
  assert.equal(rInit.resync, false);
  assert.equal(rInit.frame, initial);

  // Idle poll (same seq, empty log delta) keeps the existing frame reference.
  const rSame = mergeSpectatorFrame(initial, makeFrame(1, [], null), 1);
  assert.equal(rSame.resync, false);
  assert.equal(rSame.frame, initial);

  // Forward delta appends new entries.
  const rDelta = mergeSpectatorFrame(initial, makeFrame(2, [e2], null), 1);
  assert.equal(rDelta.resync, false);
  assert.equal(rDelta.frame?.seq, 2);
  assert.deepEqual(rDelta.frame?.log, [e1, e2]);

  // Undo (result.seq < requestedAfterSeq) replaces with the full snapshot from the server.
  const rUndo = mergeSpectatorFrame(rDelta.frame, makeFrame(1, [e1], null), 2);
  assert.equal(rUndo.resync, false);
  assert.equal(rUndo.frame?.seq, 1);
  assert.deepEqual(rUndo.frame?.log, [e1]);

  // An undo and another move bring back the same count: the full log says the reader's entry is gone.
  const e2b = { seq: 2, seat: 's1', events: [{ type: 'stepped-elsewhere' }] };
  assert.deepEqual(mergeSpectatorFrame(rDelta.frame, makeFrame(2, [e1, e2b], null), 2).frame?.log, [e1, e2b]);

  // Sequence mismatch signals resync to fetch a full snapshot.
  const rMismatch = mergeSpectatorFrame(rDelta.frame, makeFrame(3, [{ seq: 3, seat: 's0', events: [] }], null), 1);
  assert.equal(rMismatch.resync, true);
  assert.equal(rMismatch.frame, rDelta.frame);
});

test('inlineToolAriaLabel always starts with visible label text with and without badge (WCAG 2.2 SC 2.5.3)', () => {
  // No shortLabel: uses label directly.
  assert.equal(inlineToolAriaLabel({ label: 'Dossier' }), 'Dossier');
  assert.equal(inlineToolAriaLabel({ label: 'Dossier', badge: '2' }), 'Dossier 2');

  // shortLabel matches start of label: keeps full label without duplicating visible text.
  assert.equal(inlineToolAriaLabel({ label: 'Dossier details', shortLabel: 'Dossier' }), 'Dossier details');
  assert.equal(inlineToolAriaLabel({ label: 'Dossier details', shortLabel: 'Dossier', badge: '2' }), 'Dossier details 2');

  // shortLabel differs from start of label: prefixes visible text so voice control matches.
  assert.equal(inlineToolAriaLabel({ label: 'Game history', shortLabel: 'Log' }), 'Log: Game history');
  assert.equal(inlineToolAriaLabel({ label: 'Game history', shortLabel: 'Log', badge: '3' }), 'Log: Game history 3');
  assert.equal(inlineToolAriaLabel({ label: 'Score ledger', shortLabel: 'Ledger' }), 'Ledger: Score ledger');

  // Case-insensitive exact match avoids redundancy.
  assert.equal(inlineToolAriaLabel({ label: 'ledger', shortLabel: 'Ledger' }), 'Ledger');
});
