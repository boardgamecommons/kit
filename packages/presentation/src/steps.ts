// Moving a man: pick it up, then say where it goes, stop by stop when it jumps more than once, and last what it becomes. The rules still list
// whole moves. This reads each one as the places it passes, so nothing on the table can offer a step that leads to no legal move. Pure logic
// over frame.legalMoves, so node can test it.
import { canonicalJson, type Json } from '@boardgamecommons/core';
import type { Choosing } from './choose.ts';
import type { Item } from './scene.ts';

/** A legal move as a player makes it. */
export interface Step {
  /** The place the man is picked up from, each place it stops, and the one it ends on. A man kept off the board starts from its tray. */
  path: string[];
  /** What is left to say once it is there, such as what a pawn becomes. */
  choice?: string;
}

type Tap = Pick<Item, 'select' | 'move' | 'moveIndex' | 'selected'>;

export interface Steps {
  /** The place the man in hand came from. */
  from?: string;
  /** Where to show it now: its last stop, or `from` until it has one. */
  at?: string;
  /** Every place it has been so far, `from` first. */
  path: string[];
  /** A whole move waits for Confirm. */
  whole: boolean;
  /** Something here can be picked up. */
  lifts(place: string): boolean;
  /** The man in hand may go here next. */
  goes(place: string): boolean;
  /** Everywhere it may go next, for its `onto`. */
  onto: string[];
  /** Spread into the item for a place: a tap, a drop or Enter there does the right thing. Empty when nothing can be done there. */
  tap(place: string): Tap;
  /** What it may become, once it is where that is chosen. Give each one an item, and spread its `tap` into it. */
  choices: { choice: string; tap: Tap }[];
}

const starts = (path: string[], held: string[]) => held.length <= path.length && held.every((p, i) => path[i] === p);

/** `read` says how each legal move is made. `local` is the model's third argument. What is in hand lasts until anything happens at the table.
 * A tap picks a man up and another on the same man puts it down. Where a man has one way to go on, it goes; where a place ends just one
 * move, it may be tapped straight away, however many stops lie between. */
export function steps<M extends Json>({ frame, pending }: Choosing, local: string | null, read: (move: M) => Step): Steps {
  const all = frame.legalMoves.map((move, moveIndex) => ({ ...read(move as M), move, moveIndex }));
  type Way = (typeof all)[number];
  const key = pending === null ? '' : canonicalJson(pending);
  const waiting = pending === null ? undefined : all.find((w) => canonicalJson(w.move) === key);
  let held: string[] = [];
  if (local?.startsWith('{')) {
    const was = JSON.parse(local) as { seq: number; path: string[] };
    if (was.seq === frame.seq && all.some((w) => starts(w.path, was.path))) held = was.path;
  }
  // A move that was proposed some other way, such as by the shell after a reload, still shows its man on the move.
  if (waiting && !(held.length && starts(waiting.path, held))) held = waiting.path.slice(0, 1);

  const from: string | undefined = held[0];
  const ended = held.length > 1 ? all.filter((w) => w.path.length === held.length && starts(w.path, held)) : [];
  const further = all.some((w) => w.path.length > held.length && starts(w.path, held));
  // While it waits to be told what it becomes, it may still go somewhere else instead.
  const root = further ? held : held.slice(0, -1);
  const select = (path: string[]) => JSON.stringify({ seq: frame.seq, path });

  const next = new Map<string, Tap>();
  if (root.length) {
    const ways = all.filter((w) => w.path.length > root.length && starts(w.path, root));
    const shown = waiting?.path ?? held;
    const offer = (place: string, to: Way[]) => {
      // As far as they all go together.
      let path = to[0].path;
      for (const w of to) while (!starts(w.path, path)) path = path.slice(0, -1);
      const done = to.filter((w) => w.path.length === path.length);
      const one = done.length === 1 && done[0].choice === undefined ? done[0] : undefined;
      const selected = shown.length > root.length && starts(shown, path);
      // Only a move with more to come is also a choice, so that letting go of a man on its last square plays it.
      next.set(place, { ...(one ? { move: one.move, moveIndex: one.moveIndex } : {}), ...(one && to.length === 1 ? {} : { select: select(path) }), selected });
    };
    for (const stop of new Set(ways.map((w) => w.path[root.length]))) offer(stop, ways.filter((w) => w.path[root.length] === stop));
    for (const end of new Set(ways.map((w) => w.path[w.path.length - 1]))) {
      const to = ways.filter((w) => w.path[w.path.length - 1] === end);
      if (!next.has(end) && to.every((w) => w.path.length === to[0].path.length && starts(w.path, to[0].path))) offer(end, to);
    }
  }
  const lifts = new Set(all.map((w) => w.path[0]));
  return {
    from,
    at: (waiting?.path ?? held).at(-1),
    path: waiting?.path ?? held,
    whole: waiting !== undefined,
    lifts: (place) => lifts.has(place),
    goes: (place) => next.has(place),
    onto: [...next.keys()],
    tap(place) {
      const go = next.get(place);
      if (go) return go;
      if (!lifts.has(place)) return {};
      const down = place === from && held.length === 1 && !waiting;
      return { select: select(down ? [] : [place]), selected: down };
    },
    choices: ended.flatMap((w) => (w.choice === undefined ? [] : [{ choice: w.choice, tap: { move: w.move, moveIndex: w.moveIndex, selected: w === waiting } }])),
  };
}
