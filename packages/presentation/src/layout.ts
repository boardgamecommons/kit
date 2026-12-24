// Where things go: a hand of cards and a hex board. Pure geometry in scene units, so node can test it.

export interface Place {
  /** Top left corner. */
  x: number;
  y: number;
  /** Degrees, for Item.tilt. */
  tilt: number;
}

export interface HandOptions {
  /** Middle of the hand. */
  x: number;
  /** Bottom edge of the hand. */
  bottom: number;
  /** Widest the hand may be. */
  width: number;
  card: { w: number; h: number };
  /** Most cards in one row; the rest go in rows above. Default: one row. */
  perRow?: number;
  /** How much of a covered card in an upper row shows. Default half the card. */
  peek?: number;
  /** Widest space between neighbours. Default: just clear of each other. */
  step?: number;
  /** How far the ends dip below the middle. Default 0, flat. */
  arc?: number;
  /** Degrees the end cards turn. Default 0. */
  spread?: number;
}

/** Lays out a hand: a shallow fan on a wide table, staggered rows on a phone, always centred and never wider than `width`. */
export function handLayout(count: number, o: HandOptions): Place[] {
  const { w, h } = o.card;
  const perRow = Math.max(1, o.perRow ?? count);
  const rows = Math.max(1, Math.ceil(count / perRow));
  const { arc = 0, spread = 0, peek = h / 2 } = o;
  // One step for every row, so the rows of an uneven hand line up like bricks.
  const longest = Math.min(perRow, count);
  const step = Math.min(o.step ?? w + 6, longest > 1 ? (o.width - w) / (longest - 1) : w);
  return Array.from({ length: count }, (_, i) => {
    const row = Math.floor(i / perRow);
    const n = Math.min(perRow, count - row * perRow);
    // -1 at the left end, 1 at the right one, measured against a full row so a small hand stays nearly flat.
    const off = i % perRow - (n - 1) / 2;
    const t = longest > 1 ? off / ((Math.max(longest, 8) - 1) / 2) : 0;
    return { x: o.x + off * step - w / 2, y: o.bottom - h - arc + arc * t * t - (rows - 1 - row) * peek, tilt: spread * t };
  });
}

export interface HexLayout {
  /** Centre of a cell. */
  centre(q: number, r: number): [number, number];
  /** The six corners of a cell, clockwise from its top (pointy) or its right (flat). `k` scales it about the centre. */
  corners(q: number, r: number, k?: number): [number, number][];
  /** A target that tiles the board without gaps or overlaps. */
  box(q: number, r: number): { x: number; y: number; w: number; h: number };
}

/** Axial hex cells (q along a row, r down). `pointy` slants right as r grows and suits a wide table; `flat` slants down as q grows
 * and suits a phone held upright. Both keep r = 0 at the top and q = 0 at the left, so "top to bottom" stays true. `x` and `y` are
 * the centre of cell (0, 0). */
export function hexLayout(o: { radius: number; x: number; y: number; top: 'pointy' | 'flat' }): HexLayout {
  const { radius, x, y } = o;
  const pointy = o.top === 'pointy';
  const wide = Math.sqrt(3) * radius;
  const centre = (q: number, r: number): [number, number] => (pointy ? [x + (q + r / 2) * wide, y + r * 1.5 * radius] : [x + q * 1.5 * radius, y + (r + q / 2) * wide]);
  return {
    centre,
    corners(q, r, k = 1) {
      const [cx, cy] = centre(q, r);
      return Array.from({ length: 6 }, (_, i) => {
        const a = ((60 * i - (pointy ? 90 : 0)) * Math.PI) / 180;
        return [cx + radius * k * Math.cos(a), cy + radius * k * Math.sin(a)];
      });
    },
    box(q, r) {
      const [cx, cy] = centre(q, r);
      const [w, h] = pointy ? [wide, 1.5 * radius] : [1.5 * radius, wide];
      return { x: cx - w / 2, y: cy - h / 2, w, h };
    },
  };
}

/** Maps a `hexMap` vertex's integer sub-grid coordinates `(vx, vy)` to scene coordinates matching `hexLayout(o)`. */
export function hexPoint(vx: number, vy: number, o: { radius: number; x: number; y: number; top: 'pointy' | 'flat' }): [number, number] {
  const halfWide = (Math.sqrt(3) / 2) * o.radius;
  const halfRadius = o.radius / 2;
  return o.top === 'pointy'
    ? [o.x + vx * halfWide, o.y + vy * halfRadius]
    : [o.x + (3 * vx - vy) * halfRadius / 2, o.y + (vx + vy) * halfWide / 2];
}

export interface GridFrame {
  cell: number;
  ox: number;
  oy: number;
  at(gx: number, gy: number): { x: number; y: number; w: number; h: number };
}

/** Fits an integer tile grid `[minX..maxX] x [minY..maxY]` inside a scene viewport box, centred and clamped to `maxCell`. */
export function fitBounds(
  bounds: { minX: number; maxX: number; minY: number; maxY: number },
  viewport: { x: number; y: number; w: number; h: number; pad?: number; maxCell?: number },
): GridFrame {
  const pad = viewport.pad ?? 12;
  const cols = Math.max(1, bounds.maxX - bounds.minX + 1);
  const rows = Math.max(1, bounds.maxY - bounds.minY + 1);
  const availW = Math.max(1, viewport.w - pad * 2);
  const availH = Math.max(1, viewport.h - pad * 2);
  const raw = Math.min(availW / cols, availH / rows);
  const cell = viewport.maxCell !== undefined ? Math.min(raw, viewport.maxCell) : raw;
  const ox = viewport.x + (viewport.w - cols * cell) / 2 - bounds.minX * cell;
  const oy = viewport.y + (viewport.h - rows * cell) / 2 - bounds.minY * cell;
  return {
    cell,
    ox,
    oy,
    at: (gx, gy) => ({ x: ox + gx * cell, y: oy + gy * cell, w: cell, h: cell }),
  };
}
