import { simulate, TICKS, type Watch } from '#physics';
export { isqrt, TICKS, type Watch } from '#physics';
const { abs, floor, round } = Math;

/** A disc's middle, in thousandths of an inch from the middle of the board: x to the right, y down. */
export type Spot = { x: number; y: number };

export const DISC = 625;
/** The board: where each ring's line lies, and where the playing surface ends in the ditch. */
export const RING = { fifteen: 4000, ten: 8000, five: 12000, edge: 13000 } as const;
export const HOLE = 688;
export const PEG = 188;
const [A, B] = [3696, 1531];
/** Eight pegs on the fifteen line, with a gap straight ahead of every player. */
export const PEGS: readonly Spot[] = [[A, B], [B, A], [-B, A], [-A, B], [-A, -B], [-B, -A], [B, -A], [A, -B]].map(([x, y]) => ({ x, y }));

const ONE = 1 << 24;
/** Pi, in 2^24ths. */
const PI = 52707179;
/** The sine and cosine of an angle up to 45 degrees, in 2^24ths. */
function small(a: number): [number, number] {
  const x = round((a * PI) / 18000);
  const x2 = round((x * x) / ONE);
  const times = (v: number, by: number) => round((v * x2) / (ONE * by));
  const [x3, c2] = [times(x, 6), times(ONE, 2)];
  const [x5, c4] = [times(x3, 20), times(c2, 12)];
  return [x - x3 + x5 - times(x5, 42), ONE - c2 + c4 - times(c4, 30)];
}
/** The sine and cosine of an angle in hundredths of a degree, in 2^24ths. */
export function turn(angle: number): { sin: number; cos: number } {
  const a = ((angle % 36000) + 36000) % 36000;
  const quarter = floor((a + 4500) / 9000);
  const rest = a - quarter * 9000;
  const [s, c] = small(abs(rest));
  const sin = rest < 0 ? -s : s;
  const [x, y] = [[c, sin], [-sin, c], [-c, -sin], [sin, -c]][quarter % 4];
  return { sin: y + 0, cos: x + 0 };
}
/** A point turned about the middle of the board, clockwise as players see it. */
export function rotate(p: Spot, angle: number): Spot {
  const { sin, cos } = turn(angle);
  return { x: round((p.x * cos - p.y * sin) / ONE), y: round((p.x * sin + p.y * cos) / ONE) };
}

export interface Hit {
  /** The tick it happened. */
  at: number;
  kind: 'disc' | 'peg' | 'hole' | 'ditch';
  /** Which disc, and which other disc or peg. */
  a: number;
  b: number;
  /** How hard, in thousandths of an inch a second. */
  hard: number;
  x: number;
  y: number;
}
export interface Slid {
  /** Where each disc came to rest. */
  spots: Spot[];
  /** What became of each: it lies on the board, dropped in the hole, or left it for the ditch. */
  fate: ('board' | 'hole' | 'ditch')[];
  hits: Hit[];
  ticks: number;
}

/** Slides disc `shot` off at `speed`, in thousandths of an inch a second, towards `heading`, in hundredths of a degree from straight right,
 * and follows every disc until all lie still. */
export function slide(discs: readonly Spot[], shot: number, heading: number, speed: number, watch?: Watch): Slid {
  const dir = turn(heading);
  // Only an oblique release from the shooting line puts English on the disc.
  const start = discs[shot];
  const spin = abs(start.x ** 2 + start.y ** 2 - RING.five ** 2) < 30000
    ? round((start.x * dir.sin - start.y * dir.cos) / ONE) * speed / (RING.five * 32000) : 0;
  const run = simulate(BOARD, discs.map((p, i) => ({
    x: p.x, y: p.y, vx: i === shot ? round(speed * dir.cos / ONE) : 0,
    vy: i === shot ? round(speed * dir.sin / ONE) : 0, spin: i === shot ? spin : 0, active: true,
  })), watch);
  const fate: Slid['fate'] = run.bodies.map(d => d.active ? 'board' : 'ditch');
  const hits = run.impacts.map(({ tick, kind, impulse, x, y, a, b }): Hit => {
    if (kind === 'hole20') fate[a] = 'hole';
    return { at: tick, kind: kind === 'hole20' ? 'hole' : kind === 'rail' ? 'ditch' : kind, a, b, hard: impulse, x, y };
  });
  return { spots: run.bodies.map(({ x, y }) => ({ x, y })), fate, hits, ticks: run.tick };
}

export const DRAG = 27 * TICKS * TICKS / 1024;
const BOARD = {
  radius: DISC, pegRadius: PEG, pegs: PEGS, gutter: RING.edge, rail: 13935,
  drag: DRAG, gutterDrag: 160000, hole: { mouth: 400, dwell: 34, lip: 560 },
};
