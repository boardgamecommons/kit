// What every room needs besides the kernel, wherever it runs: a host's MatchRoom, or a table on the player's own device
// (apps/web/src/local). Both must treat a game's rules the same way, or the same moves could end differently.
import { frameFromView, playBotsWithStatus } from './index.ts';
import type { GameHost, Status } from './index.ts';
import type { Frame, Json, MatchRecord, SeatId } from './types.ts';

/** Runs once in a new realm before a game's rules. It takes away the clock and unseeded chance, and freezes the built-in
 * prototypes and namespaces so one call can't change what the next one sees. */
export const RULES_PRELUDE = `delete globalThis.Date;
Math.random = function random() { throw new Error('Math.random is not available to game rules; use the seeded rng from @boardgamecommons/core.'); };
for (const o of [Object.prototype, Array.prototype, String.prototype, Number.prototype, Boolean.prototype, RegExp.prototype, Map.prototype, Set.prototype, Math, JSON]) Object.freeze(o);`;

/** A long run of bot moves, such as a table everyone has left, is not worth watching move by move. */
const MAX_STEPS = 12;

/** Moves bot seats as playBotsWithStatus does, and also returns the match as it stood before them and after each of their
 * moves, so a room can send one frame for each. A long run keeps the start and its last moves. */
export async function playBotsInSteps(host: GameHost, rec: MatchRecord, maxMoves: number, status?: Status): Promise<{ rec: MatchRecord; status: Status; steps: MatchRecord[] }> {
  const steps = [rec];
  const settled = await playBotsWithStatus(host, rec, maxMoves, status, (next) => {
    steps.push(next);
    if (steps.length > MAX_STEPS) steps.splice(1, 1);
  });
  return { ...settled, steps };
}

/** The frame of a step the match has already moved past: there is nothing to play or take back, and the clock is a later turn's. */
export function passedFrame({ turnDeadlineMs, serverNowMs, ...frame }: Frame): Frame {
  return { ...frame, legalMoves: [], canUndo: false };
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

// Rematches: who sits where, and the score that carries on. Both know seats only, never who has them.

/** Games finished in a row of rematches, and how many each seat's player has won. Winners who share a game each count it. */
export type Session = { games: number; wins: Record<SeatId, number> };

/** The score with one more finished game in it. */
export function countGame(before: Session | null | undefined, winners: SeatId[]): Session {
  const wins = { ...before?.wins };
  for (const seat of winners) wins[seat] = (wins[seat] ?? 0) + 1;
  return { games: (before?.games ?? 0) + 1, wins };
}

/** Each seat of a rematch, with the seat its player had. `swap` moves everyone round one, bots too. */
export const rematchSeats = (seats: SeatId[], swap: boolean): Record<SeatId, SeatId> =>
  Object.fromEntries(seats.map((seat, i) => [seat, swap ? seats[(i + seats.length - 1) % seats.length] : seat]));

/** The score as a rematch's seats begin with it. */
export const moveSession = (score: Session, from: Record<SeatId, SeatId>): Session => ({
  games: score.games,
  wins: Object.fromEntries(Object.entries(from).flatMap(([seat, was]) => (score.wins[was] ? [[seat, score.wins[was]]] : []))),
});
