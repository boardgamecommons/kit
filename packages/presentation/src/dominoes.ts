// Dominoes, and the line they make: it starts in the middle, runs both ways, turns a corner at each edge, and always fits its box.
import type { G, Paint } from './paint.ts';
import { darker } from './pieces.ts';

export type DominoEnds = readonly [number, number];

const [L, M, R] = [0.24, 0.5, 0.76];
/** Pips by number, up to a double nine set. The far row first. */
const PIPS: [number, number][][] = [
  [], [[M, M]], [[L, L], [R, R]], [[L, L], [M, M], [R, R]], [[L, L], [R, L], [L, R], [R, R]], [[L, L], [R, L], [M, M], [L, R], [R, R]],
  [[L, L], [R, L], [L, M], [R, M], [L, R], [R, R]], [[L, L], [R, L], [L, M], [M, M], [R, M], [L, R], [R, R]],
  [[L, L], [M, L], [R, L], [L, M], [R, M], [L, R], [M, R], [R, R]], [[L, L], [M, L], [R, L], [L, M], [M, M], [R, M], [L, R], [M, R], [R, R]],
];
/** From four up the pips are coloured, as on sets that go to nine, but their number always says it too. */
const INK = ['#1f2430', '#1f2430', '#1f2430', '#1f2430', '#1f2430', '#1f2430', '#1f2430', '#6b3fa0', '#1c6b3c', '#a3372b'];

export const dominoName = ([a, b]: DominoEnds): string => (a === b ? `double ${a}` : `${Math.max(a, b)} ${Math.min(a, b)}`);

/** Paints a domino along the longer side of its box: the first end on the left, or on top. `null` shows its back, in the two colours of `back`,
 * lit and in shade. */
export function domino(g: G, w: number, h: number, ends: DominoEnds | null, p: Paint, back: readonly [string, string] = ['#4a3f38', '#2b2420']): void {
  const across = w > h;
  const [long, short] = across ? [w, h] : [h, w];
  const edge = p.contrast ? 0 : short * 0.09;
  const r = short * 0.14;
  g.save();
  const box = (x: number, y: number, bw: number, bh: number) => {
    g.beginPath();
    g.roundRect(x, y, bw, bh, r);
  };
  if (!p.contrast) {
    box(0, 0, w, h);
    g.fillStyle = darker(ends ? '#efe4cc' : back[1], 0.35);
    g.fill();
  }
  box(0, 0, w, h - edge);
  if (p.contrast) g.fillStyle = ends ? '#ffffff' : '#000000';
  else {
    const lit = g.createLinearGradient(0, 0, w * 0.4, h);
    lit.addColorStop(0, ends ? '#fffbf0' : back[0]);
    lit.addColorStop(1, ends ? '#efe4cc' : back[1]);
    g.fillStyle = lit;
  }
  g.fill();
  [g.lineWidth, g.strokeStyle] = p.contrast ? [Math.max(1.5, short * 0.05), ends ? '#000000' : '#ffffff'] : [short * 0.025, 'rgba(255, 255, 255, 0.7)'];
  g.stroke();
  if (ends) {
    const size = long / 2;
    // Pips keep their pattern, turned with the tile.
    const [cw, ch] = across ? [size, h - edge] : [w, (h - edge) / 2];
    ends.forEach((n, k) => {
      const [x0, y0] = across ? [k * cw, 0] : [0, k * ch];
      for (const [px, py] of PIPS[n] ?? []) {
        const [x, y] = across ? [py, px] : [px, py];
        g.beginPath();
        g.arc(x0 + x * cw, y0 + y * ch, short * (n > 6 ? 0.085 : 0.1), 0, Math.PI * 2);
        g.fillStyle = p.contrast ? '#000000' : INK[n];
        g.fill();
        if (p.contrast) continue;
        [g.lineWidth, g.strokeStyle] = [short * 0.02, 'rgba(255, 255, 255, 0.55)'];
        g.stroke();
      }
    });
    g.beginPath();
    if (across) g.moveTo(w / 2, short * 0.12), g.lineTo(w / 2, h - edge - short * 0.12);
    else g.moveTo(short * 0.12, (h - edge) / 2), g.lineTo(w - short * 0.12, (h - edge) / 2);
    [g.lineWidth, g.strokeStyle] = [short * 0.04, p.contrast ? '#000000' : 'rgba(60, 42, 24, 0.6)'];
    g.stroke();
    if (!p.contrast) {
      // The brass pin.
      g.beginPath();
      g.arc(w / 2, (h - edge) / 2, short * 0.055, 0, Math.PI * 2);
      g.fillStyle = '#c9973a';
      g.fill();
      [g.lineWidth, g.strokeStyle] = [short * 0.015, '#6b4a14'];
      g.stroke();
    }
  }
  g.restore();
}

export interface ChainPlace {
  x: number;
  y: number;
  w: number;
  h: number;
  /** The line runs back here, so paint its second end first. */
  flip: boolean;
}
/** Where the next tile goes at one end of the line, lying along it, or across it for a double. */
export interface ChainEnd { along: ChainPlace; across: ChainPlace }

/** One arm of the line in units of half a tile, from the middle to the right, then down and back. */
function arm(doubles: readonly boolean[], start: number, wide: number): ChainPlace[] {
  let [x, y, dir, after] = [start, 0, 1, false];
  return doubles.map((double) => {
    let at: { cx: number; cy: number; w: number; h: number; flip: boolean };
    if (double) {
      at = { cx: x + dir * 0.5, cy: y, w: 1, h: 2, flip: false };
      x += dir;
    } else if (dir * x + 2 > wide / 2 && !after) {
      // Round the corner: it hangs from the end of the last tile, and the line goes on from its foot.
      at = { cx: x - dir * 0.5, cy: y + 1.5, w: 1, h: 2, flip: false };
      [x, y, dir] = [x - dir, y + 2, -dir];
    } else {
      at = { cx: x + dir, cy: y, w: 2, h: 1, flip: dir < 0 };
      x += dir * 2;
    }
    after = double;
    return { x: at.cx - at.w / 2, y: at.cy - at.h / 2, w: at.w, h: at.h, flip: at.flip };
  });
}

/** The whole line in units, its first tile in the middle, with the next place at each end. */
function line(doubles: readonly boolean[], first: number, wide: number) {
  const half = doubles[first] ? 0.5 : 1;
  const run = (tiles: readonly boolean[], back: boolean) => {
    const turn = (p: ChainPlace): ChainPlace => (back ? { ...p, x: -p.x - p.w, y: -p.y - p.h } : p);
    const [along, across] = [false, true].map((d) => arm([...tiles, d], half, wide).map(turn));
    return { laid: along.slice(0, -1), end: { along: along[tiles.length], across: across[tiles.length] } };
  };
  const right = run(doubles.slice(first + 1), false);
  const left = run(doubles.slice(0, first).reverse(), true);
  const middle: ChainPlace = { x: -half, y: half === 1 ? -0.5 : -1, w: half * 2, h: half === 1 ? 1 : 2, flip: false };
  return { places: [...left.laid.reverse(), middle, ...right.laid], ends: { left: left.end, right: right.end } };
}

const bounds = (l: ReturnType<typeof line>) => {
  const all = [...l.places, l.ends.left.along, l.ends.left.across, l.ends.right.along, l.ends.right.across];
  return { x: Math.min(...all.map((p) => p.x)), y: Math.min(...all.map((p) => p.y)), right: Math.max(...all.map((p) => p.x + p.w)), bottom: Math.max(...all.map((p) => p.y + p.h)) };
};

const widths = new Map<string, number>();
/** How wide the rows are, so that a full line comes out as large as it can. It depends on the box and the set, never on the line so far, so
 * tiles already down do not take a new way round as it grows. */
function rowWidth(aspect: number, most: number): number {
  const key = `${aspect.toFixed(3)}:${most}`;
  let best = widths.get(key);
  if (best !== undefined) return best;
  const full = Array.from({ length: most }, (_, i) => i % 4 === 0);
  let top = 0;
  best = 6;
  for (let wide = 6; wide <= most * 2; wide++) {
    const size = Math.min(...[0, most >> 1, most - 1].map((first) => {
      const b = bounds(line(full, first, wide));
      return Math.min(aspect / (b.right - b.x), 1 / (b.bottom - b.y));
    }));
    if (size > top) [top, best] = [size, wide];
  }
  widths.set(key, best);
  return best;
}

/** Lays out a line of dominoes in `box`, the next place at both ends included. `doubles` says which tiles are doubles, from the left end to the
 * right, and `first` which one was played first. Every tile is written left end first; paint the ends the other way round where `flip` is set.
 * `most` is the size of the set: 28 to double six, 55 to double nine. `unit` is the largest half a tile may be. */
export function chainLayout(doubles: readonly boolean[], o: { first: number; box: { x: number; y: number; w: number; h: number }; most?: number; unit?: number }): { places: ChainPlace[]; ends: { left: ChainEnd; right: ChainEnd } | null; unit: number } {
  const { box, most = 28, unit: largest = 48 } = o;
  if (!doubles.length) return { places: [], ends: null, unit: largest };
  const l = line(doubles, o.first, rowWidth(box.w / box.h, most));
  const b = bounds(l);
  const unit = Math.min(largest, box.w / (b.right - b.x), box.h / (b.bottom - b.y));
  // The first tile stays in the middle of the box for as long as there is room.
  const keep = (from: number, size: number, low: number, high: number) => Math.min(from + size - high * unit, Math.max(from - low * unit, from + size / 2));
  const [x, y] = [keep(box.x, box.w, b.x, b.right), keep(box.y, box.h, b.y, b.bottom)];
  const set = (p: ChainPlace): ChainPlace => {
    const gap = unit * 0.03;
    return { x: x + p.x * unit + gap, y: y + p.y * unit + gap, w: p.w * unit - gap * 2, h: p.h * unit - gap * 2, flip: p.flip };
  };
  const end = (e: ChainEnd): ChainEnd => ({ along: set(e.along), across: set(e.across) });
  return { places: l.places.map(set), ends: { left: end(l.ends.left), right: end(l.ends.right) }, unit };
}

/** Stands `count` dominoes on end in front of their owner, in as few rows as keep each at least `least` wide. A hand too large for that at any
 * number of rows comes out as large as `width` and `height` allow, so check the size before you count on a finger hitting one. */
export function dominoRack(count: number, o: { x: number; bottom: number; width: number; height: number; most: number; least: number; gap?: number }): { x: number; y: number; w: number; h: number }[] {
  const { gap = 4 } = o;
  let [rows, w] = [1, 0];
  for (let r = 1; r <= Math.max(1, count); r++) {
    const size = Math.min(o.most, (o.width + gap) / Math.ceil(count / r) - gap, ((o.height + gap) / r - gap) / 2);
    if (size > w) [rows, w] = [r, size];
    if (size >= o.least) break;
  }
  const each = Math.ceil(count / rows);
  return Array.from({ length: count }, (_, i) => {
    const row = Math.floor(i / each);
    const n = Math.min(each, count - row * each);
    return { x: o.x + ((i % each) - n / 2) * (w + gap) + gap / 2, y: o.bottom - (rows - row) * (w * 2 + gap) + gap, w, h: w * 2 };
  });
}
