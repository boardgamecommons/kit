// Deterministic, lazily-checkpointed replay frame reconstruction inside MatchRoom.
// Runs every rules call through the room's GameHost (env.SANDBOX) so untrusted designer rules
// never leave the QuickJS sandbox.
import { frameFromView, type Frame, type GameHost, type Json, type MatchRecord, type SeatId } from '@boardgamecommons/core';

const setupSeed = (seed: string) => `${seed}:setup`;
const moveSeed = (seed: string, seq: number) => `${seed}:move:${seq}`;

export interface ReplayFrameResult {
  moveIndex: number;
  totalMoves: number;
  frame: Frame;
}

export interface RoomReplay {
  readonly totalMoves: number;
  frameAt(host: GameHost, moveIndex: number, seat: SeatId | null): Promise<ReplayFrameResult>;
}

/** Creates a lazily-checkpointed replay cache for a finished MatchRecord. */
export function createRoomReplay(
  rec: MatchRecord,
  seatNames?: Record<SeatId, string>,
  opts?: { checkpointInterval?: number },
): RoomReplay {
  const totalMoves = rec.log.length;
  const checkpointInterval = Math.max(1, Math.floor(opts?.checkpointInterval ?? Math.max(10, Math.ceil(totalMoves / 50))));
  const checkpoints = new Map<number, Json>([[totalMoves, rec.state]]);
  let last: { moveIndex: number; state: Json } | null = null;

  async function stateAt(host: GameHost, targetIndex: number): Promise<Json> {
    const clamped = Math.max(0, Math.min(totalMoves, Math.floor(targetIndex)));
    const exact = checkpoints.get(clamped);
    if (exact !== undefined) return exact;
    if (last && last.moveIndex === clamped) return last.state;

    let baseIndex = -1;
    let state: Json | undefined;
    for (const [idx, saved] of checkpoints) {
      if (idx <= clamped && idx > baseIndex) {
        baseIndex = idx;
        state = saved;
      }
    }
    if (last && last.moveIndex <= clamped && last.moveIndex > baseIndex) {
      baseIndex = last.moveIndex;
      state = last.state;
    }

    if (baseIndex < 0) {
      state = await host.setup(rec.seats, setupSeed(rec.seed), rec.options);
      checkpoints.set(0, state);
      baseIndex = 0;
    }

    let current: Json = state!;
    for (let i = baseIndex; i < clamped; i++) {
      const entry = rec.log[i];
      if (entry.kind === 'abandon') {
        current = await host.abandon(current, entry.seat);
      } else {
        const res = await host.apply(current, entry.seat, entry.move, moveSeed(rec.seed, entry.seq));
        if (!res.ok) {
          throw new Error(`Replay diverged at move ${entry.seq}: ${res.error}`);
        }
        current = res.state;
      }
      const step = i + 1;
      if (step % checkpointInterval === 0) {
        checkpoints.set(step, current);
      }
    }

    last = { moveIndex: clamped, state: current };
    return current;
  }

  async function frameAt(host: GameHost, moveIndex: number, seat: SeatId | null): Promise<ReplayFrameResult> {
    const clamped = Math.max(0, Math.min(totalMoves, Math.floor(moveIndex)));
    const state = await stateAt(host, clamped);
    const view = await host.view(state, seat);
    const partialRec: MatchRecord = {
      ...rec,
      seq: clamped === 0 ? 0 : rec.log[clamped - 1].seq,
      state,
      log: rec.log.slice(0, clamped),
    };
    const readOnlyView = { ...view, legalMoves: [], tableBallot: undefined };
    const built = frameFromView(
      partialRec,
      seat,
      readOnlyView,
      seatNames && Object.keys(seatNames).length ? { seatNames } : undefined,
    );
    return {
      moveIndex: clamped,
      totalMoves,
      frame: {
        ...built,
        legalMoves: [],
        canUndo: false,
      },
    };
  }

  return {
    get totalMoves() {
      return totalMoves;
    },
    frameAt,
  };
}
