import { headingOf, speedOf, startSpot, worth, type Disc } from '../src/index.ts';
import { DISC, DRAG, HOLE, PEG, PEGS, RING, slide, type Spot } from '../src/physics.ts';
import type { Aim } from './model.ts';

export interface Ahead {
  /** Where the disc's middle gets to before it touches anything, on the board. */
  end: Spot;
  meets: { kind: 'disc'; disc: Disc } | { kind: 'peg'; at: Spot } | { kind: 'edge' } | null;
  /** It passes over the hole, or stops at it. */
  hole: boolean;
}
/** What lies ahead of a flick with no wobble in it. */
export function ahead(aim: Pick<Aim, 'from' | 'angle' | 'power'>, discs: readonly Disc[], face: number): Ahead {
  const at = startSpot(aim.from, face);
  const heading = (headingOf(aim.from, aim.angle, face) * Math.PI) / 18000;
  const [ux, uy] = [Math.cos(heading), Math.sin(heading)];
  let far = speedOf(aim.power) ** 2 / (2 * DRAG);
  let meets: Ahead['meets'] = null;
  const touch = (p: Spot, near: number, what: NonNullable<Ahead['meets']>) => {
    const [dx, dy] = [p.x - at.x, p.y - at.y];
    const along = dx * ux + dy * uy;
    const off2 = dx * dx + dy * dy - along * along;
    if (along <= 0 || off2 >= near * near) return;
    const t = along - Math.sqrt(near * near - off2);
    if (t < far) [far, meets] = [Math.max(0, t), what];
  };
  for (const disc of discs) touch(disc, 2 * DISC, { kind: 'disc', disc });
  for (const p of PEGS) touch(p, DISC + PEG, { kind: 'peg', at: p });
  const b = at.x * ux + at.y * uy;
  const edge = -b + Math.sqrt(b * b - (at.x * at.x + at.y * at.y) + RING.edge * RING.edge);
  if (edge < far) [far, meets] = [edge, { kind: 'edge' }];
  const middle = -b;
  const end = { x: at.x + ux * far, y: at.y + uy * far };
  const hole = middle > 0 && Math.abs(at.x * uy - at.y * ux) < HOLE && (middle <= far || Math.hypot(end.x, end.y) < HOLE);
  // Only a clear path to the cup needs a dwell check. Never predict a rebound.
  if (hole && (!meets || middle < far)) {
    const first = slide([at], 0, headingOf(aim.from, aim.angle, face), speedOf(aim.power)).hits[0];
    if (first?.kind === 'hole' && Math.hypot(first.x - at.x, first.y - at.y) <= far)
      return { end: { x: 0, y: 0 }, meets: null, hole: true };
  }
  return { end, meets, hole };
}

/** The guide in words. */
export function aheadInWords(a: Ahead, whose: (d: Disc) => string): string {
  const over = a.hole ? 'over the hole, then ' : '';
  if (a.meets?.kind === 'disc') return `${over}hits ${whose(a.meets.disc)} disc`;
  if (a.meets?.kind === 'peg') return `${over}hits a peg`;
  if (a.meets?.kind === 'edge') return `${over}runs off the board`;
  const ring = worth(a.end);
  return a.hole && Math.hypot(a.end.x, a.end.y) < HOLE ? 'stops at the hole' : `${over}stops ${ring ? `in the ${ring} ring` : 'on the outer line'}`;
}
