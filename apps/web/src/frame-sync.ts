// Pure frame-delta merging and move-acknowledgement helpers for seated WebSockets and spectator polling.
import type { Frame, ServerMessage } from '@boardgamecommons/core';

export type FrameMessage = Extract<ServerMessage, { t: 'frame' }>;

/** Checks whether an incoming frame (delta or full snapshot) acknowledges an in-flight move. */
export function shouldAckMove(unacked: { seq: number } | null, frame: Frame): boolean {
  return Boolean(unacked && (frame.answered || frame.log.some((x) => x.seq > unacked.seq && (x.seat === frame.seat || x.mine))));
}

/** Merges a WebSocket frame message into the local frame, or signals a sync request on sequence mismatch. */
export function mergeFrameMessage(current: Frame | null, msg: FrameMessage): { frame: Frame | null; resync: boolean } {
  if (msg.logFromSeq === undefined) return { frame: msg.frame, resync: false };
  if (current !== null && msg.logFromSeq === current.seq) {
    return { frame: { ...msg.frame, log: [...current.log, ...msg.frame.log] }, resync: false };
  }
  return { frame: current, resync: true };
}

/** Merges a spectator public-frame response, falling back to full snapshots on undo or sequence mismatch. */
export function mergeSpectatorFrame(
  current: Frame | null,
  result: Frame,
  requestedAfterSeq: number | null,
): { frame: Frame | null; resync: boolean } {
  if (requestedAfterSeq === null) return { frame: result, resync: false };
  if (result.seq < requestedAfterSeq) return { frame: result, resync: false };
  if (current === null || current.seq !== requestedAfterSeq) return { frame: current, resync: true };
  // Entries the reader already had mean the whole log came back: its part was rewritten, even if the count matches.
  if (result.log.some((e) => e.seq <= requestedAfterSeq)) return { frame: result, resync: false };
  if (result.seq === current.seq) {
    // Same moves; only the turn clock may have changed (#68).
    if (current.turnDeadlineMs === result.turnDeadlineMs) return { frame: current, resync: false };
    const { turnDeadlineMs, serverNowMs, ...rest } = current;
    return { frame: { ...rest, ...(result.turnDeadlineMs !== undefined ? { turnDeadlineMs: result.turnDeadlineMs } : {}), ...(result.serverNowMs !== undefined ? { serverNowMs: result.serverNowMs } : {}) }, resync: false };
  }
  return { frame: { ...result, log: [...current.log, ...result.log] }, resync: false };
}
