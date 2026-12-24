// For a game whose moves take a while to watch, such as discs sliding to rest. Frames wait their turn here and each is shown in steps, so a
// quick bot never cuts a slow slide short. The player's own frame is always the newest; only the picture runs behind.
import type { ToGame } from '@boardgamecommons/core';
import { useEffect, useReducer, useRef } from 'react';
import { motionOff, motionSpeed } from './motion-setting.ts';

/** One step of showing a move, and how long it lasts. */
export interface ShownStep { name: string; ms: number }

/** What to draw now. `step` is null once the move has been shown and the table is at rest. */
export interface Shown { msg: ToGame; step: string | null }

/** The steps still to come, first to last. */
export class Showing {
  private queue: { msg: ToGame; step: ShownStep | null }[] = [];
  private newest: ToGame;
  now: Shown;
  constructor(first: ToGame) {
    this.newest = first;
    this.now = { msg: first, step: null };
  }
  /** Takes the next message. `still` shows it at once, as does anything but the very next move: a table joined late, or a move taken back. */
  add(msg: ToGame, still: boolean, steps: (next: ToGame, prev: ToGame) => ShownStep[]): void {
    const prev = this.newest;
    this.newest = msg;
    if (msg.frame.seq === prev.frame.seq) {
      const last = this.queue.at(-1);
      if (last) last.msg = msg;
      else this.now = { ...this.now, msg };
      return;
    }
    const mine = still || msg.frame.seq !== prev.frame.seq + 1 ? [] : steps(msg, prev);
    if (!mine.length && (still || !this.queue.length)) {
      this.queue = [];
      this.now = { msg, step: null };
      return;
    }
    const idle = !this.queue.length;
    this.queue.push(...mine.map((step) => ({ msg, step })), { msg, step: null });
    if (idle) this.now = { msg, step: mine[0].name };
  }
  /** How long the step on show lasts, or null at rest. */
  get ms(): number | null {
    return this.queue[0]?.step?.ms ?? (this.queue.length ? 0 : null);
  }
  /** On to the next step. */
  next(): void {
    this.queue.shift();
    const to = this.queue[0];
    if (!to) return;
    this.now = { msg: to.msg, step: to.step?.name ?? null };
    if (!to.step && this.queue.length === 1) this.queue = [];
  }
}

/** For `useExtra`: which message to draw, and which step of it. `steps` says how a move is shown; none, and it simply is. It must not change. */
export function useShown(msg: ToGame, steps: (next: ToGame, prev: ToGame) => ShownStep[]): Shown {
  const showing = useRef<Showing>(null);
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const taken = useRef(msg);
  showing.current ??= new Showing(msg);
  // Taken while drawing, so the new move's first step is what this very frame shows.
  if (taken.current !== msg) {
    taken.current = msg;
    showing.current.add(msg, motionOff() || document.hidden, steps);
  }
  const { now, ms } = showing.current;
  useEffect(() => {
    if (ms === null) return;
    const timer = setTimeout(() => {
      showing.current!.next();
      redraw();
    }, ms / motionSpeed());
    return () => clearTimeout(timer);
  }, [now.msg.frame.seq, now.step]);
  return now;
}
