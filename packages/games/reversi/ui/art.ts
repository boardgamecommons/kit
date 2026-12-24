// Reversi's look: emerald felt squares set in a walnut frame, and turned wooden discs, ebony on one face and bone on the other, with the
// other colour showing at the rim. Painted once here; the Kit draws it on both renderers, turns the discs over and casts their shadows.
import { darker, frame, HC_MARK, lighter, outline, type G, type Paint, type TableArt } from '@boardgamecommons/presentation';
import { N, type Side } from '../src/board.ts';
import { COLOURS, type ReversiScene, type Thing } from './model.ts';

const palette = (p: Paint) => (p.contrast ? (p.dark ? COLOURS.dark : COLOURS.light) : COLOURS.table);

const circle = (g: G, x: number, y: number, r: number) => {
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
};

/** A disc lying `up` side up. Black carries one turned ring and White two, so neither face leans on colour alone. */
export function reversiDisc(g: G, x: number, y: number, r: number, up: Side, p: Paint): void {
  const c = palette(p);
  const [face, back] = [c.disc[up - 1], c.disc[2 - up]];
  g.save();
  if (p.contrast) {
    circle(g, x, y, r);
    g.fillStyle = face;
    g.fill();
    [g.lineWidth, g.strokeStyle] = [Math.max(2, r * 0.1), c.line];
    g.stroke();
  } else {
    // The far face shows as a thin edge below.
    circle(g, x, y + r * 0.1, r);
    g.fillStyle = darker(back, up === 1 ? 0.18 : 0.1);
    g.fill();
    circle(g, x, y - r * 0.03, r * 0.985);
    const lit = g.createLinearGradient(x - r * 0.6, y - r, x + r * 0.5, y + r);
    lit.addColorStop(0, lighter(face, up === 1 ? 0.3 : 0.6));
    lit.addColorStop(0.45, face);
    lit.addColorStop(1, darker(face, up === 1 ? 0.45 : 0.14));
    g.fillStyle = lit;
    g.fill();
  }
  const y0 = p.contrast ? y : y - r * 0.03;
  for (const k of up === 1 ? [0.66] : [0.72, 0.5]) {
    circle(g, x, y0, r * k);
    [g.lineWidth, g.strokeStyle, g.globalAlpha] = [r * (p.contrast ? 0.07 : 0.05), c.ring[up - 1], p.contrast ? 1 : 0.4];
    g.stroke();
  }
  g.restore();
}

export const art: TableArt<ReversiScene> = {
  surface: { material: 'walnut', tint: '#241a16' },

  board(g, s, p) {
    const { x, y, size, cell } = s.board;
    const c = palette(p);
    const rim = s.width === 420 ? 6 : 30;
    g.fillStyle = p.contrast ? c.board : p.material('felt', c.board);
    g.fillRect(x - 1, y - 1, size + 2, size + 2);
    frame(g, x - rim, y - rim, size + rim * 2, size + rim * 2, { width: rim, radius: rim * 0.6, material: 'walnut', tint: '#5b3a26' }, p);
    [g.lineWidth, g.strokeStyle] = [p.contrast ? 1.5 : 2, c.line];
    g.beginPath();
    for (let k = 1; k < N; k++) {
      g.moveTo(x + k * cell, y);
      g.lineTo(x + k * cell, y + size);
      g.moveTo(x, y + k * cell);
      g.lineTo(x + size, y + k * cell);
    }
    g.stroke();
    if (!p.contrast) {
      // Each square catches the lamp along the stitched line above it.
      [g.lineWidth, g.strokeStyle] = [1, 'rgba(190, 240, 210, 0.13)'];
      g.beginPath();
      for (let k = 0; k < N; k++) {
        g.moveTo(x, y + k * cell + 1.8);
        g.lineTo(x + size, y + k * cell + 1.8);
        g.moveTo(x + k * cell + 1.8, y);
        g.lineTo(x + k * cell + 1.8, y + size);
      }
      g.stroke();
    }
    g.fillStyle = c.line;
    for (const dx of [2, 6])
      for (const dy of [2, 6]) {
        circle(g, x + dx * cell, y + dy * cell, cell * 0.07);
        g.fill();
      }
  },
  boardKey: (s) => String(s.width),

  piece(g, t, p) {
    const c = palette(p);
    const [x, y] = [t.w / 2, t.h / 2];
    if (t.kind === 'square') {
      // Where you may play: a small ring, not a disc.
      if (!t.offer) return;
      circle(g, x, y, t.w * 0.15);
      [g.lineWidth, g.strokeStyle] = [t.w * 0.045, p.contrast ? c.line : 'rgba(236, 250, 240, 0.72)'];
      g.stroke();
    } else if (t.kind === 'disc') {
      const r = t.w / 2 - 1;
      reversiDisc(g, x, y, r, t.up, p);
      if (t.selected) {
        if (p.contrast) {
          circle(g, x, y, r * 1.08);
          [g.lineWidth, g.strokeStyle] = [r * 0.36, HC_MARK.halo];
          g.stroke();
        }
        circle(g, x, y, r * 1.07);
        [g.lineWidth, g.strokeStyle] = [r * (p.contrast ? 0.2 : 0.13), p.contrast ? HC_MARK.chosen : '#ffcf5c'];
        g.stroke();
      } else if (t.last) {
        circle(g, x, y - (p.contrast ? 0 : r * 0.03), r * 0.17);
        g.fillStyle = c.disc[2 - t.up];
        g.fill();
      }
    } else {
      g.beginPath();
      g.roundRect(0, 0, t.w, t.h, 14);
      g.fillStyle = p.contrast ? c.board : 'rgba(20, 12, 8, 0.55)';
      g.fill();
      [g.lineWidth, g.strokeStyle] = [1.5, p.contrast ? c.line : 'rgba(255, 235, 205, 0.22)'];
      g.stroke();
      if (t.active) outline(g, t.w, t.h, { radius: 14, state: 'chosen' }, p);
      const small = t.h < 90;
      reversiDisc(g, small ? 26 : 38, t.h / 2, small ? 15 : 23, t.owner, p);
    }
  },

  /** Your disc, faint, where it would go. */
  pointed(g, t, p) {
    if (t.kind !== 'square' || !t.offer) return;
    g.globalAlpha = 0.6;
    reversiDisc(g, t.w / 2, t.h / 2, t.w * 0.42, t.offer, p);
  },

  look: (t: Thing) => (t.kind === 'square' ? `square:${t.w}:${t.offer}` : t.kind === 'disc' ? `disc:${t.w}:${t.up}:${t.last}:${Boolean(t.selected)}` : `seat:${t.w}:${t.owner}:${t.active}`),
  height: (t) => (t.kind === 'disc' ? 1.4 : 0),
  cut: (t) => t.kind === 'disc',

  moments(next, prev, fx) {
    const before = new Map(prev.items.flatMap((t) => (t.kind === 'disc' && !t.selected ? [[t.id, t.up] as const] : [])));
    const down = next.items.find((t) => t.kind === 'disc' && t.last);
    if (!down || down.kind !== 'disc' || before.has(down.id)) return;
    fx.ring(down.id, { colour: down.up === 1 ? '#8a94a0' : '#fff8e6', radius: next.board.cell * 1.2 });
    const turned = next.items.filter((t) => t.kind === 'disc' && before.has(t.id) && before.get(t.id) !== t.up).length;
    if (turned > 3) fx.rise(down.id, `+${turned}`, { size: 28 });
  },
};
