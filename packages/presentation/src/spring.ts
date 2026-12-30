// A critically damped spring, solved exactly. Stepped by formula and never by small additions, so a slow phone at 12 frames a second lands a piece
// in the same place, along the same curve, as a fast one at 120. Arithmetic only, so node can test it.

export interface Spring {
  x: number;
  /** Units a second. */
  v: number;
}

/** Moves a spring `ms` nearer `to`, at a stiffness of `omega` radians a second. True while it still moves. Once it is within `near` and slow
 * it is exactly at `to` with no speed left, so a table at rest has nothing to draw. */
export function spring(s: Spring, to: number, omega: number, ms: number, near = 0.05): boolean {
  const dt = ms / 1000;
  const y = s.x - to;
  const b = s.v + omega * y;
  const fade = Math.exp(-omega * dt);
  s.x = to + (y + b * dt) * fade;
  s.v = (s.v - omega * b * dt) * fade;
  if (Math.abs(s.x - to) > near || Math.abs(s.v) > near * omega) return true;
  [s.x, s.v] = [to, 0];
  return false;
}

/** How much of its way a spring let go at rest has come after `ms`, 0 to 1. */
export const come = (omega: number, ms: number): number => {
  const t = (omega * Math.max(0, ms)) / 1000;
  return 1 - (1 + t) * Math.exp(-t);
};

/** How fast a piece may still be drifting away from where it is going, in units a second. */
const ASTRAY = 1200;

/** The speed of a hand, as much of it as a piece may keep. Towards its place, `gap` units on, it never has enough to run past and come back;
 * any other way it makes a small curve. */
export function carried(v: number, gap: number, omega: number): number {
  const on = Math.abs(gap) * omega;
  return gap >= 0 ? Math.max(-ASTRAY, Math.min(on, v)) : Math.max(-on, Math.min(ASTRAY, v));
}
