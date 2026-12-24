// Terraces' look: glazed ceramic tiles set into a walnut garden on warm limestone. Painted once here; the Kit draws it on the GPU stage
// and on Compatibility, moves the pieces and casts their shadows.
import { contour, darker, frame, lighter, outline, socket, tile, type G, type Paint, type TableArt } from '@boardgamecommons/presentation';
import { KIND_COLOUR, type GardenScene, type Thing, type TileKind } from './model.ts';

const CREAM = '#fff8e6';

/** Each kind's painted ornament, `w` across. */
export function motif(g: G, kind: TileKind, x: number, y: number, w: number, p: Paint): void {
  const u = w / 40;
  const deep = darker(KIND_COLOUR[kind], 0.42);
  g.save();
  g.translate(x + w / 2, y + w / 2);
  g.scale(u, u);
  [g.lineCap, g.lineJoin] = ['round', 'round'];
  const paint = (draw: () => void) => {
    // A darker line under the slip gives the brushwork its edge.
    if (!p.contrast) {
      g.save();
      g.translate(0.7, 1.1);
      [g.fillStyle, g.strokeStyle] = [deep, deep];
      draw();
      g.restore();
    }
    [g.fillStyle, g.strokeStyle] = [CREAM, CREAM];
    draw();
  };
  if (kind === 'herb')
    paint(() => {
      g.lineWidth = 1.8;
      g.beginPath();
      g.moveTo(0, 17);
      g.quadraticCurveTo(1.5, 2, 0, -15);
      g.stroke();
      for (const [ly, s] of [[9, 1], [1, 0.92], [-7, 0.76]])
        for (const side of [-1, 1]) {
          g.beginPath();
          g.moveTo(0, ly);
          g.bezierCurveTo(side * 4 * s, ly - 9 * s, side * 13 * s, ly - 10 * s, side * 15 * s, ly - 6 * s);
          g.bezierCurveTo(side * 13 * s, ly + 1 * s, side * 6 * s, ly + 2 * s, 0, ly);
          g.fill();
        }
      g.beginPath();
      g.ellipse(0, -15, 2.6, 5, 0, 0, Math.PI * 2);
      g.fill();
    });
  else if (kind === 'bloom') {
    paint(() => {
      for (let i = 0; i < 5; i++) {
        g.save();
        g.rotate((i * Math.PI * 2) / 5);
        g.beginPath();
        g.moveTo(0, -3);
        g.bezierCurveTo(-10, -8, -8, -19, -2, -18);
        g.lineTo(0, -15.5);
        g.lineTo(2, -18);
        g.bezierCurveTo(8, -19, 10, -8, 0, -3);
        g.fill();
        g.restore();
      }
    });
    g.beginPath();
    g.arc(0, 0, 4.4, 0, Math.PI * 2);
    g.fillStyle = '#f2b33d';
    g.fill();
    [g.lineWidth, g.strokeStyle] = [1.2, deep];
    g.stroke();
  } else if (kind === 'vine')
    paint(() => {
      g.lineWidth = 2.6;
      for (const turn of [0, Math.PI]) {
        g.save();
        g.rotate(turn);
        g.beginPath();
        g.moveTo(0, 0);
        g.bezierCurveTo(3, -12, 17, -13, 15, -3);
        g.bezierCurveTo(13.5, 3, 6, 1, 8.5, -4);
        g.stroke();
        for (const [lx, ly, a] of [[4, -10, -0.5], [14, -11.5, 0.5], [16, 2, 1.9]]) {
          g.save();
          g.translate(lx, ly);
          g.rotate(a);
          g.beginPath();
          g.moveTo(0, 0);
          g.quadraticCurveTo(-4, -4.5, 0, -8.5);
          g.quadraticCurveTo(4, -4.5, 0, 0);
          g.fill();
          g.restore();
        }
        g.restore();
      }
    });
  else
    paint(() => {
      g.lineWidth = 2;
      for (const [rx, ry, dash] of [[17, 11.5, [30, 7]], [11, 7.2, [18, 6]], [5, 3, []]] as const) {
        g.setLineDash([...dash]);
        g.beginPath();
        g.ellipse(0, 3, rx, ry, 0, 0.4, Math.PI * 2 + 0.4);
        g.stroke();
      }
      g.setLineDash([]);
      g.beginPath();
      g.moveTo(0, -17);
      g.bezierCurveTo(5, -10, 4.6, -5, 0, -5);
      g.bezierCurveTo(-4.6, -5, -5, -10, 0, -17);
      g.fill();
    });
  g.restore();
}

/** A garden tile. Where it meets its own kind the glaze runs across the seam, so a bed reads as one planting. */
function garden(g: G, t: { tile: TileKind; joins: number; w: number; h: number }, p: Paint): void {
  const [up, right, down, left] = [1, 2, 4, 8].map((b) => (t.joins & b) !== 0);
  const gap = t.w * 0.045;
  const side = t.w * 0.05;
  const lift = p.contrast ? 0 : side * 0.4;
  const [x0, y0, x1, y1] = [left ? -0.4 : gap, up ? lift - 0.4 : gap, right ? t.w + 0.4 : t.w - gap, down ? t.h + lift + 0.4 : t.h - gap];
  const r = t.w * 0.12;
  g.save();
  g.translate(x0, y0);
  tile(g, x1 - x0, y1 - y0, { colour: KIND_COLOUR[t.tile], corners: [up || left ? 0 : r, up || right ? 0 : r, down || right ? 0 : r, down || left ? 0 : r], side, joined: down }, p);
  g.restore();
  // A painted border on the open sides only.
  const m = t.w * 0.115;
  g.save();
  [g.strokeStyle, g.lineWidth, g.globalAlpha, g.lineCap] = [CREAM, t.w * 0.016, p.contrast ? 1 : 0.7, 'round'];
  g.beginPath();
  const [a, b, c, d] = [left ? 0 : m, up ? 0 : m, right ? t.w : t.w - m, down ? t.h : t.h - m];
  if (!up) g.moveTo(a, m), g.lineTo(c, m);
  if (!down) g.moveTo(a, t.h - m), g.lineTo(c, t.h - m);
  if (!left) g.moveTo(m, b), g.lineTo(m, d);
  if (!right) g.moveTo(t.w - m, b), g.lineTo(t.w - m, d);
  // Where two joined sides meet round an empty corner, the border turns the corner with them.
  const [ea, eb, ec, ed] = [0, t.w, 0, t.h];
  for (const [bit, on, cx, cy, ex, ey] of [[16, up && left, m, m, ea, ec], [32, up && right, t.w - m, m, eb, ec], [64, down && right, t.w - m, t.h - m, eb, ed], [128, down && left, m, t.h - m, ea, ed]] as const)
    if (on && !(t.joins & bit)) g.moveTo(cx, ey), g.lineTo(cx, cy), g.lineTo(ex, cy);
  g.stroke();
  g.restore();
  motif(g, t.tile, t.w * 0.2, t.h * 0.19, t.w * 0.6, p);
}

/** A cloth bag, gathered at the neck with a cord. When you may draw, a line of light follows its outline. */
function bag(g: G, w: number, h: number, o: { full: boolean; state?: 'legal' | 'chosen' }, p: Paint): void {
  g.save();
  const neck = () => {
    g.moveTo(w * 0.36, h * 0.3);
    g.bezierCurveTo(w * 0.2, h * 0.16, w * 0.2, h * 0.06, w * 0.28, h * 0.04);
    g.bezierCurveTo(w * 0.4, h * 0.12, w * 0.44, h * 0.0, w * 0.5, h * 0.03);
    g.bezierCurveTo(w * 0.57, h * 0.0, w * 0.6, h * 0.12, w * 0.72, h * 0.04);
    g.bezierCurveTo(w * 0.8, h * 0.06, w * 0.8, h * 0.16, w * 0.64, h * 0.3);
  };
  const belly = () => {
    g.bezierCurveTo(w * 0.98, h * 0.46, w * 1.04, h * 0.96, w * 0.8, h * 0.98);
    g.bezierCurveTo(w * 0.62, h * 1.01, w * 0.4, h * 1.01, w * 0.2, h * 0.98);
    g.bezierCurveTo(-w * 0.04, h * 0.96, w * 0.02, h * 0.46, w * 0.36, h * 0.3);
  };
  const body = () => {
    g.beginPath();
    g.moveTo(w * 0.64, h * 0.3);
    belly();
    g.closePath();
  };
  if (o.state) {
    g.beginPath();
    neck();
    belly();
    g.closePath();
    contour(g, o.state, p);
  }
  const cloth = '#7d3b33';
  g.fillStyle = p.material('linen', o.full ? cloth : '#8d7d6c');
  g.beginPath();
  neck();
  g.closePath();
  g.fill();
  if (p.contrast) g.lineWidth = 2, (g.strokeStyle = p.dark ? '#ffffff' : '#000000'), g.stroke();
  body();
  g.fill();
  if (p.contrast) g.stroke();
  else {
    g.clip();
    const round = g.createRadialGradient(w * 0.34, h * 0.5, w * 0.05, w * 0.5, h * 0.66, w * 0.66);
    round.addColorStop(0, 'rgba(255, 226, 196, 0.38)');
    round.addColorStop(0.5, 'rgba(0, 0, 0, 0)');
    round.addColorStop(1, 'rgba(20, 6, 2, 0.62)');
    g.fillStyle = round;
    g.fillRect(0, 0, w, h * 1.05);
    [g.strokeStyle, g.lineCap] = ['rgba(30, 8, 4, 0.32)', 'round'];
    for (const [x, bend, len] of [[0.4, -0.2, 0.74], [0.47, -0.07, 0.6], [0.53, 0.05, 0.68], [0.6, 0.2, 0.78]]) {
      g.lineWidth = w * 0.02;
      g.beginPath();
      g.moveTo(w * x, h * 0.31);
      g.quadraticCurveTo(w * (x + bend), h * 0.48, w * (x + bend * 1.15), h * len);
      g.stroke();
    }
  }
  g.restore();
  g.save();
  [g.strokeStyle, g.lineWidth, g.lineCap] = [p.contrast ? '#000000' : '#d8b26a', w * 0.045, 'round'];
  g.beginPath();
  g.moveTo(w * 0.35, h * 0.295);
  g.quadraticCurveTo(w * 0.5, h * 0.34, w * 0.65, h * 0.295);
  g.stroke();
  g.lineWidth = w * 0.028;
  g.beginPath();
  g.moveTo(w * 0.6, h * 0.31);
  g.quadraticCurveTo(w * 0.72, h * 0.4, w * 0.66, h * 0.52);
  g.moveTo(w * 0.6, h * 0.31);
  g.quadraticCurveTo(w * 0.82, h * 0.36, w * 0.8, h * 0.47);
  g.stroke();
  g.restore();
}

export const art: TableArt<GardenScene> = {
  surface: { material: 'stone', tint: '#cbb487' },

  board(g, s, p) {
    const { x, y, size, across, rail } = s.garden;
    const span = size * across;
    frame(g, x - rail, y - rail, span + rail * 2, span + rail * 2, { width: rail - 2, radius: rail * 0.9, material: 'walnut' }, p);
    g.fillStyle = p.material('stone', '#8f7a56');
    g.fillRect(x - 2, y - 2, span + 4, span + 4);
    for (let i = 0; i < across * across; i++) {
      const [cx, cy] = [x + (i % across) * size, y + Math.floor(i / across) * size];
      socket(g, (g) => g.roundRect(cx + size * 0.045, cy + size * 0.045, size * 0.91, size * 0.91, size * 0.12), { colour: p.contrast ? (p.dark ? '#000000' : '#ffffff') : '#b9a273', depth: size * 0.04 }, p);
    }
    const r = s.rack;
    frame(g, r.x, r.y, r.w, r.h, { width: r.lip, radius: r.lip * 1.3, material: 'walnut' }, p);
    g.fillStyle = p.material('walnut', '#2f1d13');
    g.fillRect(r.x + r.lip, r.y + r.lip, r.w - r.lip * 2, r.h - r.lip * 2);
  },
  boardKey: (s) => `${s.garden.size}`,

  piece(g, t, p) {
    if (t.kind === 'cell') {
      if (t.legal && !t.taken) {
        g.translate(t.w * 0.045, t.h * 0.045);
        const [w, h] = [t.w * 0.91, t.h * 0.91];
        if (!p.contrast) {
          g.beginPath();
          g.roundRect(0, 0, w, h, t.w * 0.12);
          g.fillStyle = 'rgba(255, 246, 214, 0.3)';
          g.fill();
        }
        outline(g, w, h, { radius: t.w * 0.12, state: 'legal', colour: '#fff3c9' }, p);
        // Four corner marks, as a mason would set out a tile.
        if (!p.contrast) {
          [g.lineWidth, g.strokeStyle, g.lineCap] = [t.w * 0.026, '#5d4319', 'round'];
          g.beginPath();
          const [a, l] = [t.w * 0.11, t.w * 0.1];
          for (const [cx, cy, sx, sy] of [[a, a, 1, 1], [w - a, a, -1, 1], [w - a, h - a, -1, -1], [a, h - a, 1, -1]]) g.moveTo(cx + sx * l, cy), g.lineTo(cx, cy), g.lineTo(cx, cy + sy * l);
          g.stroke();
        }
      }
    } else if (t.kind === 'tile' && t.back) {
      tile(g, t.w, t.h, { colour: '#a8683f', radius: t.w * 0.14, side: 3 }, p);
    } else if (t.kind === 'tile') {
      garden(g, t, p);
      if (t.selected) outline(g, t.w, t.h, { radius: t.w * 0.13, state: 'chosen' }, p);
    } else if (t.kind === 'bag') {
      bag(g, t.w, t.h, { full: t.count > 0, state: t.moveIndex === undefined ? undefined : 'chosen' }, p);
    } else if (t.kind === 'seat') {
      // A seat: a limestone plate with its hidden tiles face down.
      g.beginPath();
      g.roundRect(0, 0, t.w, t.h, 12);
      g.fillStyle = p.material('stone', t.active ? '#f3e3bb' : '#dcc79c');
      g.fill();
      if (p.contrast || t.active) outline(g, t.w, t.h, { radius: 12, state: t.active ? 'chosen' : 'legal', colour: '#8a5a1c' }, p);
      const s = t.back;
      for (let i = 0; i < t.tiles; i++) {
        g.save();
        g.translate(t.w - t.aside - (i + 1) * (s + 5), t.h - s - 10);
        tile(g, s, s, { colour: '#a8683f', radius: s * 0.14, side: 3 }, p);
        g.restore();
      }
    }
  },

  /** The chosen tile, faint, where it would go. The Kit lights the bed it would join (Item.preview). */
  pointed(g, t, p) {
    if (t.kind !== 'cell' || !t.offer || t.taken) return;
    g.save();
    g.globalAlpha = 0.82;
    garden(g, { tile: t.offer, joins: t.joins, w: t.w, h: t.h }, p);
    g.restore();
  },

  look: (t) => {
    if (t.kind === 'cell') return `cell:${t.w}:${t.legal}:${t.taken}:${t.offer}:${t.points}:${t.joins}`;
    if (t.kind === 'tile') return `tile:${t.w}:${t.back ? 'back' : t.tile}:${t.joins}:${Boolean(t.selected)}`;
    if (t.kind === 'bag') return `bag:${t.w}:${t.count > 0}:${t.moveIndex !== undefined}:${Boolean(t.selected)}`;
    return t.kind === 'zone' ? 'zone' : `seat:${t.w}:${t.active}:${t.tiles}`;
  },
  height: (t) => ({ cell: 0, tile: 2.4, bag: 4, seat: 1.2, zone: 0 })[t.kind],

  cut: (t) => t.kind === 'bag',

  moments(next, prev, fx) {
    const had = new Set(prev.items.filter((t) => t.kind === 'tile' && t.laid).map((t) => t.data?.at));
    for (const t of next.items) {
      if (t.kind !== 'tile' || !t.laid || had.has(t.data?.at)) continue;
      const colour = lighter(KIND_COLOUR[t.tile], 0.55);
      for (const cell of t.bed) fx.ring(cell, { colour, radius: next.garden.size * 0.72 });
      fx.burst(t.id, { colour, count: 8 + t.bed.length * 5, reach: next.garden.size * (0.7 + t.bed.length * 0.08) });
      fx.rise(t.id, `+${t.bed.length}`, { size: next.garden.size * 0.42 });
    }
  },
};
