// The pegboard: one track for each side, 60 holes along and 60 back, then the last hole. A short game goes along once.
export interface Pegboard {
  x: number;
  y: number;
  w: number;
  h: number;
  sides: number;
  target: number;
  /** How far apart the holes are. */
  step: number;
  /** The middle of a hole. 0 is where a peg starts. */
  hole(side: number, n: number): [number, number];
}

export const ROW = 60;

export function pegboard(at: { x: number; y: number; w: number; h: number }, sides: number, target: number): Pegboard {
  const rows = target > ROW + 1 ? 2 : 1;
  // Holes are drilled in fives, with a little more wood between each five. The start and the last hole need room at the ends.
  const long = ROW + Math.floor((ROW - 1) / 5) * 0.6;
  const step = at.w / (long + 6);
  const lane = (at.h - 8) / (sides * rows);
  return {
    ...at,
    sides,
    target,
    step,
    hole(side, n) {
      const row = n > ROW && rows > 1 ? 1 : 0;
      const y = at.y + 4 + lane * (side * rows + row + 0.5);
      const i = row ? n - ROW - 1 : n - 1;
      const along = n === 0 ? -1.6 : i >= ROW ? long + 0.8 : i + Math.floor(i / 5) * 0.6;
      const x = at.x + step * (3.4 + along);
      return [row ? at.x * 2 + at.w - x + step * 0.4 : x, y];
    },
  };
}
