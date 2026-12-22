// Hex's look: enamel stones in hexes milled into a slab of slate, with each player's enamel running along the two edges they must join.
// Painted once here; the Kit draws it on the GPU stage and on Compatibility, moves the stones and casts their shadows.
import { darker, HC_MARK, lighter, outline, socket, stone, type G, type Paint, type TableArt } from '@boardgamecommons/presentation';
import { COLOURS, railMarkers, type HexScene, type Thing } from './model.ts';

const palette = (p: Paint) => (p.contrast ? (p.dark ? COLOURS.dark : COLOURS.light) : COLOURS.table);
const SHAPE = ['round', 'square'] as const;

const poly = (g: G, pts: [number, number][]) => {
  g.beginPath();
  for (const [x, y] of pts) g.lineTo(x, y);
  g.closePath();
};

/** The two outer sides of an edge cell, as three of its corners. Pointy boards and flat ones meet their edges at different corners. */
function edgeSides(s: HexScene, edge: 'top' | 'bottom' | 'left' | 'right', q: number, r: number): [number, number][] {
  const c = s.layout.corners(q, r);
  const pointy = Math.abs(c[0][0] - c[3][0]) < 0.01;
  const at = pointy ? { top: [5, 0, 1], bottom: [2, 3, 4], left: [3, 4, 5], right: [0, 1, 2] } : { top: [4, 5, 0], bottom: [1, 2, 3], left: [2, 3, 4], right: [5, 0, 1] };
  return at[edge].map((i) => c[i]);
}

export const art: TableArt<HexScene> = {
  surface: { material: 'slate', tint: '#1b2128' },

  board(g, s, p) {
    const { n, radius: R, layout } = s;
    const c = palette(p);
    const ends: [number, number][] = [[0, 0], [n - 1, 0], [n - 1, n - 1], [0, n - 1]].map(([q, r]) => layout.centre(q, r));

    // The slab: a rounded rhombus of paler slate, bevelled towards the lamp.
    const slab = (extra: number) => {
      poly(g, ends);
      [g.lineJoin, g.lineWidth] = ['round', (R * 1.72 + extra) * 2];
      g.stroke();
      g.fill();
    };
    if (p.contrast) {
      g.strokeStyle = g.fillStyle = p.dark ? '#ffffff' : '#000000';
      slab(2);
      g.strokeStyle = g.fillStyle = c.board;
      slab(0);
    } else {
      g.save();
      [g.shadowColor, g.shadowBlur, g.shadowOffsetX, g.shadowOffsetY] = ['rgba(0, 0, 0, 0.7)', R * 1.1 * p.scale, R * 0.2 * p.scale, R * 0.5 * p.scale];
      g.strokeStyle = g.fillStyle = '#10151a';
      slab(0);
      g.restore();
      g.strokeStyle = g.fillStyle = darker(c.board, 0.5);
      g.save();
      g.translate(0, R * 0.1);
      slab(0);
      g.restore();
      g.strokeStyle = g.fillStyle = lighter(c.board, 0.24);
      slab(-1);
      g.strokeStyle = g.fillStyle = p.material('slate', c.board);
      slab(-2.5);
    }

    // Goal rails: enamel poured along the outer sides of the edge cells.
    const rail = (owner: 0 | 1, width: number, colour: string, dy = 0) => {
      for (const edge of owner ? (['left', 'right'] as const) : (['top', 'bottom'] as const)) {
        g.beginPath();
        for (let i = 0; i < n; i++) {
          const [q, r] = edge === 'top' ? [i, 0] : edge === 'bottom' ? [n - 1 - i, n - 1] : edge === 'left' ? [0, n - 1 - i] : [n - 1, i];
          const pts = edgeSides(s, edge, q, r);
          // The corner cells are shared: each rail stops at the middle of the last side.
          if (i === n - 1) pts[2] = [(pts[1][0] + pts[2][0]) / 2, (pts[1][1] + pts[2][1]) / 2];
          for (const [x, y] of pts) g.lineTo(x, y + dy);
        }
        [g.lineWidth, g.strokeStyle, g.lineJoin, g.lineCap] = [width, colour, 'round', 'butt'];
        g.stroke();
      }
    };
    for (const owner of [0, 1] as const) {
      const colour = c.stone[owner];
      if (p.contrast) rail(owner, R * 0.72, colour);
      else {
        rail(owner, R * 0.86, 'rgba(0, 0, 0, 0.55)', 1);
        rail(owner, R * 0.7, darker(colour, 0.38), 0);
        rail(owner, R * 0.56, colour, -0.6);
      }
    }

    // The board covers the inner half of the rails, so only their outer edge shows.
    g.fillStyle = p.contrast ? c.board : p.material('slate', c.board);
    g.beginPath();
    for (let r = 0; r < n; r++)
      for (let q = 0; q < n; q++) {
        const [first, ...rest] = layout.corners(q, r, 1.01);
        g.moveTo(...first);
        for (const pt of rest) g.lineTo(...pt);
        g.closePath();
      }
    g.fill();

    // Milled hexes.
    for (let r = 0; r < n; r++)
      for (let q = 0; q < n; q++) {
        const pts = layout.corners(q, r, 0.93);
        socket(g, (g) => {
          for (const [x, y] of pts) g.lineTo(x, y);
          g.closePath();
        }, { colour: c.cell, depth: R * 0.07 }, p);
      }

    // Shape marks on the rails.
    for (const m of railMarkers(n)) {
      const [, [x, y]] = edgeSides(s, m.edge, m.q, m.r);
      const k = R * 0.2;
      g.beginPath();
      if (m.owner === 0) g.arc(x, y, k, 0, Math.PI * 2);
      else g.rect(x - k * 0.9, y - k * 0.9, k * 1.8, k * 1.8);
      [g.fillStyle, g.strokeStyle, g.lineWidth] = [p.contrast ? c.board : '#10151a', p.contrast ? (p.dark ? '#ffffff' : '#000000') : lighter(c.stone[m.owner], 0.7), R * (p.contrast ? 0.11 : 0.075)];
      g.fill();
      g.stroke();
    }
  },
  boardKey: (s) => `${s.n}:${s.radius}`,

  piece(g, t, p) {
    const c = palette(p);
    if (t.kind === 'stone') {
      const r = t.w * 0.42;
      const [x, y] = [t.w / 2, t.h / 2];
      stone(g, x, y, r, { colour: c.stone[t.owner], shape: SHAPE[t.owner], ink: c.ink }, p);
      const ring = (k: number, width: number, colour: string) => {
        g.beginPath();
        if (t.owner === 0) g.arc(x, y, r * k, 0, Math.PI * 2);
        else g.roundRect(x - r * k * 0.92, y - r * k * 0.92, r * k * 1.84, r * k * 1.84, r * 0.4);
        [g.lineWidth, g.strokeStyle] = [width, colour];
        g.stroke();
      };
      if (t.selected || t.won) {
        if (p.contrast) ring(1.16, r * 0.42, HC_MARK.halo);
        ring(1.14, r * (p.contrast ? 0.24 : 0.15), p.contrast ? HC_MARK.chosen : '#ffcf5c');
      } else if (t.last) {
        // The newest stone: two fine rings.
        const line = p.contrast ? (p.dark ? '#ffffff' : '#000000') : '#fff3d6';
        ring(1.13, r * 0.1, line);
        ring(0.72, r * 0.07, line);
      }
    } else if (t.kind === 'seat') {
      g.beginPath();
      g.roundRect(0, 0, t.w, t.h, 14);
      g.fillStyle = p.contrast ? c.board : 'rgba(255, 255, 255, 0.06)';
      g.fill();
      [g.lineWidth, g.strokeStyle] = [1.5, p.contrast ? c.ink : 'rgba(255, 255, 255, 0.16)'];
      g.stroke();
      if (t.active) outline(g, t.w, t.h, { radius: 14, state: 'chosen' }, p);
      // The owner's stone, beside the name.
      const small = t.w < 180;
      const r = small ? 14 : 28;
      stone(g, small ? 26 : 50, small ? t.h * 0.34 : t.h / 2, r, { colour: c.stone[t.owner], shape: SHAPE[t.owner], ink: c.ink }, p);
    }
  },

  /** Your stone, faint, where it would go. */
  pointed(g, t, p) {
    if (t.kind !== 'cell' || t.offer === null) return;
    const c = palette(p);
    g.globalAlpha = 0.6;
    stone(g, t.w / 2, t.h / 2, Math.max(t.w, t.h) * 0.364, { colour: c.stone[t.offer], shape: SHAPE[t.offer], ink: c.ink }, p);
  },

  look: (t: Thing) => (t.kind === 'cell' ? `cell:${t.w}:${t.offer}` : t.kind === 'stone' ? `stone:${t.w}:${t.owner}:${t.last}:${t.won}:${Boolean(t.selected)}` : `seat:${t.w}:${t.owner}:${t.active}`),
  height: (t) => (t.kind === 'stone' ? 1.8 : 0),
  cut: (t) => t.kind === 'stone',
  edge(g, t) {
    // A cell's box is as wide as its hex one way and three quarters of it the other.
    const pointy = t.w > t.h;
    const R = Math.max(t.w, t.h) / Math.sqrt(3);
    for (let i = 0; i < 6; i++) {
      const a = ((60 * i - (pointy ? 90 : 0)) * Math.PI) / 180;
      g.lineTo(t.w / 2 + R * Math.cos(a), t.h / 2 + R * Math.sin(a));
    }
    g.closePath();
  },

  moments(next, prev, fx) {
    const had = new Set(prev.items.filter((t) => t.kind === 'stone' && !t.selected).map((t) => t.id));
    for (const t of next.items) if (t.kind === 'stone' && !t.selected && !had.has(t.id)) fx.ring(t.id, { colour: lighter(COLOURS.table.stone[t.owner], 0.4), radius: next.radius * 1.5 });
    if (next.chain.length && !prev.chain.length) {
      for (const end of [next.chain[0], next.chain.at(-1)!]) fx.burst(end, { count: 26, reach: next.radius * 3.4 });
    }
  },
};
