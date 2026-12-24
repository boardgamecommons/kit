// Go's look: an oak board with inked lines on a dark walnut table, black slate stones and white shell ones. Painted once here; the Kit
// draws it on the GPU stage and on Compatibility, moves the stones and casts their shadows.
import { darker, frame, HC_MARK, lighter, outline, type G, type Paint, type TableArt } from '@boardgamecommons/presentation';
import type { Side } from '../src/board.ts';
import { COLOURS, type GoScene, type Thing } from './model.ts';

const palette = (p: Paint) => (p.contrast ? (p.dark ? COLOURS.dark : COLOURS.light) : COLOURS.table);

const disc = (g: G, x: number, y: number, r: number) => {
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
};

/** A biconvex stone: matte slate for Black, polished shell with its fine growth lines for White. */
export function goStone(g: G, x: number, y: number, r: number, side: Side, p: Paint): void {
  const c = palette(p);
  g.save();
  disc(g, x, y, r);
  if (p.contrast) {
    g.fillStyle = c.stone[side - 1];
    g.fill();
    [g.lineWidth, g.strokeStyle] = [Math.max(1.5, r * 0.12), c.line];
    g.stroke();
    return g.restore();
  }
  const dome = g.createRadialGradient(x - r * 0.36, y - r * 0.46, r * 0.05, x, y, r * 1.08);
  const stops = side === 1 ? [[0, '#6d747d'], [0.3, '#3a3f46'], [0.75, '#1d2024'], [1, '#0c0d0f']] : [[0, '#ffffff'], [0.45, '#f9f5ea'], [0.82, '#e6dfcf'], [1, '#a79d88']];
  for (const [at, colour] of stops) dome.addColorStop(at as number, colour as string);
  g.fillStyle = dome;
  g.fill();
  if (side === 2 && r > 12) {
    g.clip();
    [g.lineWidth, g.strokeStyle] = [r * 0.035, 'rgba(120, 104, 74, 0.2)'];
    for (let k = -2; k <= 3; k++) {
      g.beginPath();
      g.ellipse(x + r * 0.1, y - r * 1.9 + k * r * 0.34, r * 2, r * 1.9, 0.1, 0.2, Math.PI - 0.2);
      g.stroke();
    }
  }
  g.restore();
}

/** Whose point it is, in the count: a small square in that player's colour. */
function mark(g: G, x: number, y: number, size: number, owner: Side, p: Paint): void {
  const c = palette(p);
  g.fillStyle = c.stone[owner - 1];
  g.fillRect(x - size / 2, y - size / 2, size, size);
  [g.lineWidth, g.strokeStyle] = [Math.max(1, size * 0.12), owner === 1 && (!p.contrast || !p.dark) ? '#f4efe4' : p.contrast ? c.line : '#1d2024'];
  g.strokeRect(x - size / 2, y - size / 2, size, size);
}

export const art: TableArt<GoScene> = {
  surface: { material: 'walnut', tint: '#2a1c15' },

  board(g, s, p) {
    const { x, y, size, cell, from, shown } = s.board;
    const c = palette(p);
    const rim = s.width === 420 ? 6 : 26;
    if (!p.contrast) {
      g.fillStyle = p.material('oak', c.board);
      g.fillRect(x - 2, y - 2, size + 4, size + 4);
      // A wash over the grain, so the lines and stones are what stands out.
      [g.fillStyle, g.globalAlpha] = [c.board, 0.62];
      g.fillRect(x - 2, y - 2, size + 4, size + 4);
      g.globalAlpha = 1;
    } else {
      g.fillStyle = c.board;
      g.fillRect(x, y, size, size);
    }
    frame(g, x - rim, y - rim, size + rim * 2, size + rim * 2, { width: rim, radius: rim * 0.6, material: 'walnut', tint: '#5b3a26' }, p);
    // Lines stop at the last one, and run on to the edge where the board does.
    const last = s.n - 1;
    const [x0, y0] = s.board.centre(from.x, from.y);
    const [x1, y1] = s.board.centre(from.x + shown - 1, from.y + shown - 1);
    const [left, right] = [from.x > 0 ? x : x0, from.x + shown <= last ? x + size : x1];
    const [top, bottom] = [from.y > 0 ? y : y0, from.y + shown <= last ? y + size : y1];
    g.save();
    [g.strokeStyle, g.lineCap] = [c.line, 'square'];
    for (let k = 0; k < shown; k++) {
      g.lineWidth = Math.max(1, cell * ([0, last].includes(from.y + k) ? 0.055 : 0.028));
      g.beginPath();
      g.moveTo(left, y0 + k * cell);
      g.lineTo(right, y0 + k * cell);
      g.stroke();
      g.lineWidth = Math.max(1, cell * ([0, last].includes(from.x + k) ? 0.055 : 0.028));
      g.beginPath();
      g.moveTo(x0 + k * cell, top);
      g.lineTo(x0 + k * cell, bottom);
      g.stroke();
    }
    g.fillStyle = c.line;
    for (const i of s.dots) {
      const [dx, dy] = [i % s.n, Math.floor(i / s.n)];
      if (!s.board.shows(dx, dy)) continue;
      disc(g, ...s.board.centre(dx, dy), Math.max(2, cell * 0.085));
      g.fill();
    }
    g.restore();
  },
  boardKey: (s) => `${s.n}:${s.width}:${s.board.from.x}:${s.board.from.y}:${s.board.shown}`,

  piece(g, t, p) {
    const c = palette(p);
    const [x, y] = [t.w / 2, t.h / 2];
    if (t.kind === 'point') {
      if (t.owner) mark(g, x, y, t.w * 0.3, t.owner, p);
    } else if (t.kind === 'stone') {
      const r = t.w / 2 - 0.5;
      if (t.dead) g.globalAlpha = 0.42;
      goStone(g, x, y, r, t.side2, p);
      g.globalAlpha = 1;
      const ring = (k: number, width: number, colour: string) => {
        disc(g, x, y, r * k);
        [g.lineWidth, g.strokeStyle] = [width, colour];
        g.stroke();
      };
      const ink = t.side2 === 1 ? c.stone[1] : c.stone[0];
      if (t.selected) {
        if (p.contrast) ring(1.06, r * 0.4, HC_MARK.halo);
        ring(1.05, r * (p.contrast ? 0.24 : 0.16), p.contrast ? HC_MARK.chosen : '#ffcf5c');
      } else if (t.dead) {
        // Dead: faded, crossed out, and counted for whoever holds the point.
        [g.lineWidth, g.strokeStyle, g.lineCap] = [r * 0.16, p.contrast ? HC_MARK.halo : '#8f1d1d', 'round'];
        const cross = () => {
          g.beginPath();
          for (const k of [-1, 1]) {
            g.moveTo(x - r * 0.62, y - r * 0.62 * k);
            g.lineTo(x + r * 0.62, y + r * 0.62 * k);
          }
          g.stroke();
        };
        if (p.contrast) {
          g.lineWidth = r * 0.36;
          cross();
          [g.lineWidth, g.strokeStyle] = [r * 0.16, HC_MARK.legal];
        }
        cross();
        if (t.owner) mark(g, x, y, r * 0.56, t.owner, p);
      } else if (t.last) ring(0.5, Math.max(1.4, r * 0.13), ink);
    } else if (t.kind === 'seat') {
      g.beginPath();
      g.roundRect(0, 0, t.w, t.h, 14);
      g.fillStyle = p.contrast ? c.board : 'rgba(20, 12, 8, 0.55)';
      g.fill();
      [g.lineWidth, g.strokeStyle] = [1.5, p.contrast ? c.line : 'rgba(255, 235, 205, 0.22)'];
      g.stroke();
      if (t.active) outline(g, t.w, t.h, { radius: 14, state: 'chosen' }, p);
      const small = t.h < 90;
      goStone(g, small ? 26 : 38, t.h / 2, small ? 14 : 22, t.owner, p);
    } else if (t.kind === 'tag') {
      // A small maple plaque.
      g.save();
      g.globalAlpha = t.can ? 1 : 0.5;
      g.beginPath();
      g.roundRect(0, 0, t.w, t.h, 10);
      g.fillStyle = p.contrast ? '#ffffff' : p.material('oak', '#e2bd84');
      g.fill();
      [g.lineWidth, g.strokeStyle] = [p.contrast ? 2 : 1.5, p.contrast ? '#000000' : lighter('#e2bd84', 0.5)];
      g.stroke();
      if (!p.contrast) {
        g.beginPath();
        g.roundRect(4, 4, t.w - 8, t.h - 8, 7);
        [g.lineWidth, g.strokeStyle] = [1, darker('#e2bd84', 0.45)];
        g.stroke();
      }
      g.restore();
      if (t.selected) outline(g, t.w, t.h, { radius: 10, state: 'chosen' }, p);
    } else {
      // The whole board, small, with the part on show ringed.
      const pad = 5;
      const step = (t.w - pad * 2) / t.n;
      g.beginPath();
      g.roundRect(0, 0, t.w, t.h, 8);
      g.fillStyle = p.contrast ? c.board : c.board;
      g.fill();
      [g.lineWidth, g.strokeStyle] = [2, p.contrast ? c.line : '#5b3a26'];
      g.stroke();
      [g.lineWidth, g.strokeStyle] = [0.5, c.line];
      g.beginPath();
      for (let k = 0; k < t.n; k++) {
        const at = pad + (k + 0.5) * step;
        g.moveTo(pad + step / 2, at);
        g.lineTo(t.w - pad - step / 2, at);
        g.moveTo(at, pad + step / 2);
        g.lineTo(at, t.h - pad - step / 2);
      }
      g.stroke();
      [...t.stones].forEach((ch, i) => {
        if (ch === '.') return;
        disc(g, pad + ((i % t.n) + 0.5) * step, pad + (Math.floor(i / t.n) + 0.5) * step, step * 0.46);
        g.fillStyle = c.stone[ch === 'X' ? 0 : 1];
        g.fill();
        [g.lineWidth, g.strokeStyle] = [0.6, c.line];
        g.stroke();
      });
      const view = () => g.strokeRect(pad + t.part.x * step, pad + t.part.y * step, t.part.shown * step, t.part.shown * step);
      [g.lineWidth, g.strokeStyle] = [5, p.contrast ? HC_MARK.halo : 'rgba(40, 20, 8, 0.75)'];
      view();
      [g.lineWidth, g.strokeStyle] = [2.5, p.contrast ? HC_MARK.chosen : '#ffcf5c'];
      view();
    }
  },

  /** Your stone, faint, where it would go. */
  pointed(g, t, p) {
    if (t.kind !== 'point' || !t.offer) return;
    g.globalAlpha = 0.6;
    goStone(g, t.w / 2, t.h / 2, t.w * 0.48, t.offer, p);
  },

  look: (t: Thing) =>
    t.kind === 'point' ? `point:${t.w}:${t.offer}:${t.owner}`
    : t.kind === 'stone' ? `stone:${t.w}:${t.side2}:${t.last}:${t.dead}:${t.owner}:${Boolean(t.selected)}`
    : t.kind === 'seat' ? `seat:${t.w}:${t.owner}:${t.active}`
    : t.kind === 'tag' ? `tag:${t.w}:${t.can}:${Boolean(t.selected)}`
    : `map:${t.w}:${t.stones}:${JSON.stringify(t.part)}`,
  height: (t) => (t.kind === 'stone' ? 1.4 : t.kind === 'tag' || t.kind === 'map' ? 1 : 0),
  cut: (t) => t.kind === 'stone',

  moments(next, prev, fx) {
    const { cell } = next.board;
    const had = new Set(prev.items.filter((t) => t.kind === 'stone' && !t.selected).map((t) => t.id));
    for (const t of next.items) if (t.kind === 'stone' && t.last && !had.has(t.id)) fx.ring(t.id, { colour: t.side2 === 1 ? '#8a94a0' : '#fff8e6', radius: Math.max(cell * 1.3, 24) });
    const taken = Object.keys(next.gone ?? {}).filter((id) => had.has(id));
    if (taken.length > 1) {
      const [x, y] = taken[0].slice('stone:'.length).split(',').map(Number);
      const [cx, cy] = next.board.centre(x, y);
      fx.rise({ x: cx, y: cy }, `+${taken.length}`, { size: 26 });
    }
  },
};
