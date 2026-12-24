// What every room needs besides the kernel, wherever it runs: a host's MatchRoom, or a table on the player's own device
// (apps/web/src/local). Both must treat a game's rules the same way, or the same moves could end differently.
import { frameFromView } from './index.ts';
import type { GameHost } from './index.ts';
import type { FigureId } from './figures.ts';
import type { Frame, HandMoment, Json, MatchRecord, SeatId, Touch } from './types.ts';

/** Runs once in a new realm before a game's rules. It takes away the clock and unseeded chance, and freezes the built-in
 * prototypes and namespaces so one call can't change what the next one sees. */
export const RULES_PRELUDE = `delete globalThis.Date;
Math.random = function random() { throw new Error('Math.random is not available to game rules; use the seeded rng from @boardgamecommons/core.'); };
for (const o of [Object.prototype, Array.prototype, String.prototype, Number.prototype, Boolean.prototype, RegExp.prototype, Map.prototype, Set.prototype, Math, JSON]) Object.freeze(o);`;

/** Names of things on a table, such as `trick:3`, `stone:6,-3` or `seat:s1`. */
const THING = /^[a-z0-9:,_-]{1,32}$/i;

function readTouch(at: unknown): Touch | null {
  if (typeof at !== 'object' || at === null) return null;
  const { on, x, y } = at as Record<string, unknown>;
  if (on !== undefined) return typeof on === 'string' && THING.test(on) ? { on } : null;
  if (typeof x !== 'number' || typeof y !== 'number' || !(Math.hypot(x, y) <= 1.01)) return null;
  return { x: Math.round(x * 100) / 100, y: Math.round(y * 100) / 100 };
}

/** Whether a message is about a hand on the table, well made or not. */
export const isHand = (msg: unknown): msg is { t: HandMoment['t'] } =>
  typeof msg === 'object' && msg !== null && ['touch', 'knock', 'wave'].includes((msg as { t?: unknown }).t as string);

/** What a room passes on of a hand message, built again field by field so that nothing else a client put in it reaches anyone. Null when
 * it isn't well made. */
export function readHand(msg: unknown): HandMoment | null {
  if (!isHand(msg)) return null;
  if (msg.t === 'wave') return { t: 'wave' };
  const { at } = msg as { at?: unknown };
  if (msg.t === 'touch' && at === null) return { t: 'touch', at };
  const touch = readTouch(at);
  return touch && { t: msg.t, at: touch };
}

// Replay: frames of a finished match, rebuilt move by move with checkpoints. Every rules call goes through the room's
// GameHost, so a game's rules never leave their sandbox.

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
  opts?: { checkpointInterval?: number; figures?: Record<SeatId, FigureId> },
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
      { seatNames, figures: opts?.figures },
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
