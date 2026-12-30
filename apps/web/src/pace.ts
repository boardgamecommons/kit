// Shows bots' moves one at a time. The room sends a frame for each, all at once, and they wait here for their turn on the
// board. Nothing waits while the player could be acting, and anything they do shows the rest at once.
import type { Frame, Settings } from '@boardgamecommons/core';

/** Before each bot's move. */
const BEAT_MS = 500;
/** However many bots move, the player waits no longer than this. */
const LONGEST_MS = 2000;
/** The most of a running turn clock that showing the bots' moves may use. */
const CLOCK_SHARE = 0.05;

const canAct = (f: Frame) => !f.outcome && f.seat !== null && f.activeSeats.includes(f.seat);

export type Pace = {
  /** A frame that carries on from the last one: it waits if it is a bot's move. */
  add(frame: Frame): void;
  /** A whole new picture of the table: it shows now, and nothing waits. */
  replace(frame: Frame | null): void;
  /** Shows the newest frame now. */
  catchUp(): void;
  stop(): void;
};

export type PaceOptions = {
  /** `more` while something is still waiting. The last frame of a game a bot ends shows twice, first with `more`, so that its move is
   * seen before the result covers the board. */
  show(frame: Frame | null, more: boolean): void;
  /** False when moves should appear as they come. */
  watching(): boolean;
  speed(): Settings['motion'] | number;
  /** How far the host's clock is ahead of this one. */
  skewMs(): number;
};

export function createPace({ show, watching, speed, skewMs }: PaceOptions): Pace {
  let shown: Frame | null = null;
  let waiting: Frame[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** When the moves now waiting must all be on the board. */
  let until: number | null = null;

  const put = (frame: Frame | null) => {
    shown = frame;
    show(frame, waiting.length > 0);
  };
  const catchUp = () => {
    clearTimeout(timer);
    timer = undefined;
    until = null;
    const last = waiting.at(-1);
    waiting = [];
    if (last) put(last);
  };
  /** How long the next frame waits. */
  const wait = (): number => {
    const next = waiting[0];
    const mover = next.log.at(-1)?.seat;
    if (!shown || mover === undefined || !next.bots.includes(mover)) return 0;
    const value = speed();
    const rate = typeof value === 'number' ? 1 / value : value === '2x' ? 0.5 : 1;
    const now = Date.now();
    until ??= now + LONGEST_MS * rate;
    const last = waiting.at(-1)!;
    if (canAct(last) && last.turnDeadlineMs !== undefined) until = Math.min(until, now + (last.turnDeadlineMs - now - skewMs()) * CLOCK_SHARE);
    return Math.max(0, Math.min(BEAT_MS * rate, (until - now) / waiting.length));
  };
  const next = () => {
    timer = undefined;
    while (waiting.length) {
      if (!watching() || speed() === 'off' || (shown && canAct(shown))) return catchUp();
      const ms = wait();
      if (ms > 0) {
        timer = setTimeout(() => {
          put(waiting.shift()!);
          next();
        }, ms);
        return;
      }
      put(waiting.shift()!);
    }
    until = null;
  };

  return {
    add(frame) {
      const newest = waiting.at(-1) ?? shown;
      // The same position again: a name or a clock changed.
      if (newest && frame.seq === newest.seq) {
        if (waiting.length) waiting[waiting.length - 1] = frame;
        else put(frame);
        return;
      }
      waiting.push(frame);
      if (frame.outcome && frame.bots.includes(frame.log.at(-1)?.seat ?? '')) waiting.push(frame);
      if (timer === undefined) next();
    },
    replace(frame) {
      waiting = [];
      catchUp();
      put(frame);
    },
    catchUp,
    stop() {
      clearTimeout(timer);
      timer = undefined;
      waiting = [];
    },
  };
}
