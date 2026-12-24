// What one finger on the bare table means: a tap knocks, a press or a slide points, and a quick wiggle while pointing waves.
export type GestureEvent = 'knock' | 'point' | 'wave' | 'end';

/** Held this long without lifting, a press points. */
export const HOLD_MS = 250;
/** Moved this far, in CSS px, a press points at once. */
export const SLOP = 10;
const SWING = 18;
const SWINGS = 3;
const SWING_MS = 1100;

/** One finger from press to lift. Times are in ms and places in CSS px. */
export class Gesture {
  private at: { x: number; y: number; t: number } | null = null;
  private pointing = false;
  private turnX = 0;
  private way = 0;
  private turns: number[] = [];
  private tell: (e: GestureEvent) => void;

  constructor(tell: (e: GestureEvent) => void) {
    this.tell = tell;
  }

  press(x: number, y: number, t: number): void {
    this.at = { x, y, t };
    this.pointing = false;
    this.turnX = x;
    this.way = 0;
    this.turns = [];
  }

  /** Call when the hold may have run out. */
  tick(t: number): void {
    if (this.at && !this.pointing && t - this.at.t >= HOLD_MS) this.point();
  }

  move(x: number, y: number, t: number): void {
    if (!this.at) return;
    if (!this.pointing && Math.hypot(x - this.at.x, y - this.at.y) > SLOP) this.point();
    const step = x - this.turnX;
    if (Math.abs(step) <= SWING) return;
    const way = Math.sign(step);
    if (this.way && way !== this.way) {
      this.turns = [...this.turns.filter((u) => t - u < SWING_MS), t];
      if (this.turns.length >= SWINGS) {
        this.turns = [];
        this.tell('wave');
      }
    }
    this.way = way;
    this.turnX = x;
  }

  lift(t: number): void {
    this.tick(t);
    const { pointing, at } = this;
    this.at = null;
    if (at) this.tell(pointing ? 'end' : 'knock');
  }

  /** The browser took the finger, or the table went away. */
  cancel(): void {
    const { pointing, at } = this;
    this.at = null;
    if (at && pointing) this.tell('end');
  }

  private point(): void {
    this.pointing = true;
    this.tell('point');
  }
}
