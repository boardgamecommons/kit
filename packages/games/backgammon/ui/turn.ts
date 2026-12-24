// A turn being put together. The rules take a whole turn as one move, so the checkers a player has moved so far are a local choice: they lie
// where they were put, any of them can go back, and only the finished turn is offered for Confirm.
import type { Json, ToGame } from '@boardgamecommons/core';
import { keyOf, nextSteps, OFF, step, stepsOf, written, type Next, type Position, type Step } from '../src/board.ts';
import type { Move, State } from '../src/index.ts';
import { position, rolled, type Side } from '../src/men.ts';
import { laid } from './checkers.ts';

/** `at` is the frame this belongs to: a choice lasts until anything happens at the table. */
interface Kept { at: number; steps: Step[]; from: number | null; whole?: true }

export interface Place {
  /** What a tap here comes to. */
  select: string;
  /** The finished turn, when this finishes it. */
  move?: Json;
  moveIndex?: number;
  hits: boolean;
  back: boolean;
}

export interface Turn {
  /** The steps played so far, and the number each used. */
  steps: Step[];
  used: number[];
  left: number[];
  /** Something in `left` can still be played. */
  more: boolean;
  now: Position;
  /** The point the checker in hand stands on. */
  from: number | null;
  /** Every point with a checker that can move on or go back, and what choosing it comes to. */
  sources: Map<number, string>;
  /** The ones among them with a checker that can move on. */
  open: Set<number>;
  /** Where the checker in hand can go. */
  places: Map<number, Place>;
  /** The index of the finished turn among the legal moves. */
  done: number | undefined;
  /** The turn with everything from the step at `i` on taken back. */
  before(i: number): string;
  /** An illegal turn to try, so that the rules say why. */
  refused(point: number): Json;
}

const replayed = (start: Position, numbers: number[], steps: readonly Step[]): { now: Position; left: number[]; used: number[] } | null => {
  let [now, left] = [start, numbers];
  const used: number[] = [];
  for (const [from, to] of steps) {
    const next = nextSteps(now, left).find((n) => n.from === from && n.to === to);
    if (!next) return null;
    used.push(next.die);
    [now, left] = [next.after, next.left];
  }
  return { now, left, used };
};

/** Every place one checker can reach with one number or several. Where two ways there end differently, such as past a checker that one of
 * them hits, the player has to stop on the way. */
function reach(now: Position, left: number[], from: number): Map<number, { steps: Step[]; after: Position; left: number[] }> {
  const out = new Map<number, { steps: Step[]; after: Position; left: number[]; key: string; twice?: boolean }>();
  const go = (p: Position, rest: number[], at: number, steps: Step[]) => {
    for (const n of nextSteps(p, rest)) {
      if (n.from !== at) continue;
      const way = { steps: [...steps, [n.from, n.to] as Step], after: n.after, left: n.left, key: keyOf(n.after) };
      const had = out.get(n.to);
      if (!had) out.set(n.to, way);
      else if (had.steps.length > way.steps.length) out.set(n.to, way);
      else if (had.key !== way.key && had.steps.length === way.steps.length) had.twice = true;
      if (n.to !== OFF) go(n.after, n.left, n.to, way.steps);
    }
  };
  go(now, left, from, []);
  for (const [to, way] of out) if (way.twice) out.delete(to);
  return out;
}

const kept = (local: string | null, at: number): Kept | null => {
  if (!local?.startsWith('{')) return null;
  const k = JSON.parse(local) as Kept;
  return k.at === at ? k : null;
};

export function turnOf({ frame, pending }: Pick<ToGame, 'frame' | 'pending'>, side: Side, local: string | null): Turn {
  const s = frame.view as unknown as State;
  const start = position(s.men, side);
  const numbers = rolled(s, side);
  const waiting = pending as Move | null;
  const k = kept(local, frame.seq);
  let steps = k?.steps ?? [];
  if (waiting?.kind === 'play' && !k?.whole) steps = stepsOf(waiting.steps);
  const played = replayed(start, numbers, steps) ?? { now: start, left: numbers, used: [] };
  if (played.used.length !== steps.length) steps = [];
  const { now, left, used } = played;
  if (k?.whole) [laid.at, laid.steps] = [frame.seq, steps];

  const write = (to: Omit<Kept, 'at'>) => JSON.stringify({ at: frame.seq, ...to } satisfies Kept);
  const ends = new Map<string, number>();
  const whole = (after: Position): number | undefined => {
    if (!ends.size) frame.legalMoves.forEach((m, i) => {
      const move = m as unknown as Move;
      if (move.kind === 'play') ends.set(keyOf(stepsOf(move.steps).reduce((p, [a, b]) => step(p, a, b), start)), i);
    });
    return ends.get(keyOf(after));
  };

  /** The last step that brought a checker to a point, if the rest of the turn still stands without it. */
  const undone = (point: number): Step[] | null => {
    for (let i = steps.length - 1; i >= 0; i--) {
      if (steps[i][1] !== point) continue;
      const rest = steps.filter((_, j) => j !== i);
      return replayed(start, numbers, rest) ? rest : null;
    }
    return null;
  };

  const next: Next[] = nextSteps(now, left);
  const sources = new Map<number, string>();
  for (let point = 0; point <= 25; point++) if (next.some((n) => n.from === point) || undone(point)) sources.set(point, write({ steps, from: point }));
  const from = k && !waiting && k.from !== null && sources.has(k.from) ? k.from : null;
  // Putting the checker down again offers a finished turn once more.
  const done = next.length || !steps.length ? undefined : whole(now);
  if (from !== null) sources.set(from, write(done === undefined ? { steps, from: null } : { steps, from: null, whole: true }));

  const places = new Map<number, Place>();
  if (from !== null) {
    for (const [to, way] of reach(now, left, from)) {
      const end = nextSteps(way.after, way.left).length ? undefined : whole(way.after);
      const all = [...steps, ...way.steps];
      places.set(to, {
        select: write(end === undefined ? { steps: all, from: null } : { steps: all, from: null, whole: true }),
        ...(end === undefined ? {} : { move: frame.legalMoves[end], moveIndex: end }),
        hits: way.after[26 + 25] > now[26 + 25],
        back: false,
      });
    }
    const rest = undone(from);
    if (rest) places.set(steps.findLast(([, to]) => to === from)![0], { select: write({ steps: rest, from: null }), hits: false, back: true });
  }

  return {
    steps, used, left, more: next.length > 0, now, from, sources, open: new Set(next.map((n) => n.from)), places, done,
    before: (i) => write({ steps: steps.slice(0, i), from: null }),
    refused(point) {
      const [a, b] = from !== null && from !== point ? [from, point] : [point, Math.max(OFF, point - (left[0] ?? 1))];
      return { kind: 'play', steps: written([...steps, [a, b]]) };
    },
  };
}
