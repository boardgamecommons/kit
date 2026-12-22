// Deterministic client-side replay engine with periodic state checkpointing.
// Runs inside the dedicated replay Web Worker (and in Node unit tests) using @boardgamecommons/core's replay().
import { frameFromView, replay, stateHash, type Frame, type GameHost, type Json, type LogEntry, type MatchInit, type MatchRecord, type SeatId } from '@boardgamecommons/core';

export interface ReplayPayload {
  version: string;
  seats: SeatId[];
  bots: SeatId[];
  seed: string;
  options?: Json;
  log: LogEntry[];
  finalHash: string;
}

export interface ReplayEngineOptions {
  /** Number of moves between cached state checkpoints (default: 10). */
  checkpointInterval?: number;
  /** Seat perspective for view projection; null renders the public spectator view. */
  seat?: SeatId | null;
  /** Optional display names for seats to include on reconstructed frames. */
  seatNames?: Record<SeatId, string>;
}

export interface ReplayEngine {
  readonly totalMoves: number;
  readonly finalHash: string;
  /** Replays the full match via core's replay(), caches checkpoints, and verifies finalHash. */
  init(): Promise<{ totalMoves: number; finalHash: string }>;
  /** Reconstructs a read-only Frame at moveIndex (0 = initial setup, N = after log[N - 1]). */
  frameAt(moveIndex: number): Promise<Frame>;
}

const moveSeed = (seed: string, seq: number) => `${seed}:move:${seq}`;

function cloneJson<T extends Json>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/** Creates a checkpointed deterministic replay engine backed by @boardgamecommons/core's replay(). */
export function createReplayEngine(host: GameHost, payload: ReplayPayload, opts: ReplayEngineOptions = {}): ReplayEngine {
  const checkpointInterval = Math.max(1, Math.floor(opts.checkpointInterval ?? 10));
  const perspectiveSeat = opts.seat ?? null;
  const seatNames = opts.seatNames;
  const totalMoves = payload.log.length;
  const checkpoints = new Map<number, Json>();
  const frameCache = new Map<number, Frame>();
  let initialized = false;

  const initParams: MatchInit = {
    version: payload.version,
    seats: [...payload.seats],
    bots: [...payload.bots],
    seed: payload.seed,
    ...(payload.options !== undefined ? { options: payload.options } : {}),
  };

  async function init(): Promise<{ totalMoves: number; finalHash: string }> {
    checkpoints.clear();
    frameCache.clear();
    let step = 0;

    // Wrap the GameHost so core's replay() populates checkpoints as it verifies the entire match.
    const recordingHost: GameHost = {
      ...host,
      async setup(seats, rngSeed, options) {
        const state = await host.setup(seats, rngSeed, options);
        checkpoints.set(0, cloneJson(state));
        return state;
      },
      async apply(state, seat, move, rngSeed) {
        const res = await host.apply(state, seat, move, rngSeed);
        if (res.ok) {
          step++;
          if (step % checkpointInterval === 0 || step === totalMoves) {
            checkpoints.set(step, cloneJson(res.state));
          }
        }
        return res;
      },
      async abandon(state, seat) {
        const next = await host.abandon(state, seat);
        step++;
        if (step % checkpointInterval === 0 || step === totalMoves) {
          checkpoints.set(step, cloneJson(next));
        }
        return next;
      },
    };

    const { state: finalState, hash } = await replay(recordingHost, initParams, payload.log);
    if (!checkpoints.has(totalMoves)) {
      checkpoints.set(totalMoves, cloneJson(finalState));
    }
    if (hash !== payload.finalHash) {
      throw new Error(`Replay verification failed: reconstructed state hash (${hash.slice(0, 12)}) does not match match hash (${payload.finalHash.slice(0, 12)}).`);
    }
    initialized = true;
    return { totalMoves, finalHash: hash };
  }

  async function stateAt(targetIndex: number): Promise<Json> {
    if (!initialized) throw new Error('Replay engine has not been initialised.');
    const clamped = Math.max(0, Math.min(totalMoves, Math.floor(targetIndex)));
    const exact = checkpoints.get(clamped);
    if (exact !== undefined) return cloneJson(exact);

    // Find the highest checkpoint at or below clamped.
    let baseIndex = 0;
    for (const cp of checkpoints.keys()) {
      if (cp <= clamped && cp > baseIndex) baseIndex = cp;
    }
    const baseState = checkpoints.get(baseIndex);
    if (baseState === undefined) {
      throw new Error('Replay checkpoint 0 is missing.');
    }

    let state = cloneJson(baseState);
    for (let i = baseIndex; i < clamped; i++) {
      const entry = payload.log[i];
      if (entry.kind === 'abandon') {
        state = await host.abandon(state, entry.seat);
      } else {
        const res = await host.apply(state, entry.seat, entry.move, moveSeed(payload.seed, entry.seq));
        if (!res.ok) {
          throw new Error(`Replay diverged at move ${entry.seq}: ${res.error}`);
        }
        state = res.state;
      }
    }
    return state;
  }

  async function frameAt(moveIndex: number): Promise<Frame> {
    if (!initialized) throw new Error('Replay engine has not been initialised.');
    const clamped = Math.max(0, Math.min(totalMoves, Math.floor(moveIndex)));
    const cached = frameCache.get(clamped);
    if (cached) return cached;

    const state = await stateAt(clamped);
    if (clamped === totalMoves && stateHash(state) !== payload.finalHash) {
      throw new Error('Replay final state hash mismatch.');
    }

    const view = await host.view(state, perspectiveSeat);
    const logSlice = payload.log.slice(0, clamped);
    const seq = clamped === 0 ? 0 : payload.log[clamped - 1].seq;
    const rec: MatchRecord = {
      version: payload.version,
      seats: [...payload.seats],
      bots: [...payload.bots],
      seed: payload.seed,
      ...(payload.options !== undefined ? { options: payload.options } : {}),
      seq,
      state,
      log: logSlice,
      revealBarrierSeq: 0,
    };

    // Strip interactive controls so the game iframe renders historical state purely read-only.
    const readOnlyView = { ...view, legalMoves: [], tableBallot: undefined };
    const built = frameFromView(rec, perspectiveSeat, readOnlyView, seatNames ? { seatNames } : undefined);
    const frame: Frame = {
      ...built,
      legalMoves: [],
      canUndo: false,
    };

    // Keep a bounded LRU-ish cache of recent frames for smooth scrubbing.
    if (frameCache.size >= 64) {
      const oldest = frameCache.keys().next().value;
      if (oldest !== undefined) frameCache.delete(oldest);
    }
    frameCache.set(clamped, frame);
    return frame;
  }

  return {
    get totalMoves() {
      return totalMoves;
    },
    get finalHash() {
      return payload.finalHash;
    },
    init,
    frameAt,
  };
}
