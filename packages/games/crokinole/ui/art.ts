// Crokinole's look: a maple board let into a walnut rail, with ink lines, rubber-shod pegs round the middle ring and a dished hole, and
// turned discs in ebony, maple and stained blue. Painted once here; the Kit draws it on both renderers and casts the shadows.
import { veneer, darker, HC_MARK, lighter, outline, type G, type Paint, type TableArt } from '@boardgamecommons/presentation';
import { HOLE, PEG, PEGS, RING } from '../src/physics.ts';
import { placeOf, RIM, type CrokinoleScene, type Thing } from './model.ts';

/** Every disc keeps 3:1 against the board, or carries an outline that does. */
export const COLOURS = {
  table: { board: '#96602f', line: '#2a160a', ditch: '#1c120c', disc: ['#1d1512', '#f3e6c8', '#1f5f9c'], ring: ['#c9a877', '#6b4a22', '#e8f1fb'], edge: ['#1d1512', '#f3e6c8', '#e8f1fb'] },
  light: { board: '#ffffff', line: '#000000', ditch: '#d0d0d0', disc: ['#000000', '#ffffff', '#0b4f9e'], ring: ['#ffffff', '#000000', '#ffffff'], edge: ['#000000', '#000000', '#000000'] },
  dark: { board: '#000000', line: '#ffffff', ditch: '#303030', disc: ['#000000', '#ffffff', '#3f8ff0'], ring: ['#ffffff', '#000000', '#000000'], edge: ['#ffffff', '#ffffff', '#ffffff'] },
} as const;
const palette = (p: Paint) => (p.contrast ? (p.dark ? COLOURS.dark : COLOURS.light) : COLOURS.table);

const circle = (g: G, x: number, y: number, r: number) => {
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
};

function finish(gradient: CanvasGradient, ...colours: string[]) {
  colours.forEach((colour, i) => gradient.addColorStop(i / (colours.length - 1), colour));
  return gradient;
}

function bevel(g: G, x: number, y: number, r: number, width: number, inset = false) {
  const d = r * (inset ? -0.72 : 0.72);
  circle(g, x, y, r);
  g.strokeStyle = finish(g.createLinearGradient(x - d, y - d, x + d, y + d),
    '#fff5d6', '#f4b96999', '#60351477', '#271106df');
  g.lineWidth = width;
  g.stroke();
}

/** A turned wooden disc. Dark has one ring, Light two and Blue a dot, so none is told by its colour alone. */
export function crokinoleDisc(g: G, x: number, y: number, r: number, owner: number, p: Paint, raised = false): void {
  const c = palette(p);
  const face = c.disc[owner];
  g.save();
  if (p.contrast) {
    circle(g, x, y, r - 0.6);
    g.fillStyle = face;
    g.fill();
    [g.lineWidth, g.strokeStyle] = [Math.max(1.4, r * 0.14), c.edge[owner]];
    g.stroke();
  } else {
    contact(g, x, y, r, p, raised);
    // The side of the disc, then its top a little nearer the lamp.
    circle(g, x, y + r * 0.09, r);
    g.fillStyle = darker(face, 0.45);
    g.fill();
    circle(g, x, y - r * 0.05, r * 0.97);
    const lit = g.createLinearGradient(x - r * 0.6, y - r, x + r * 0.5, y + r);
    lit.addColorStop(0, lighter(face, owner === 1 ? 0.6 : 0.34));
    lit.addColorStop(0.5, face);
    lit.addColorStop(1, darker(face, owner === 1 ? 0.16 : 0.4));
    g.fillStyle = lit;
    g.fill();
    bevel(g, x, y - r * 0.05, r * 0.91, r * 0.12);
    for (const fraction of [0.35, 0.66, 0.72]) {
      circle(g, x, y - r * 0.05, fraction * r);
      g.lineWidth = r * 0.035;
      g.strokeStyle = owner === 1 ? '#652e143d' : '#ffe6be35';
      g.stroke();
    }
    // A shallow dish in the top catches the light on its far side.
    circle(g, x, y - r * 0.05, r * 0.78);
    [g.lineWidth, g.strokeStyle] = [Math.max(0.6, r * 0.05), owner === 1 ? 'rgba(90, 60, 20, 0.35)' : 'rgba(255, 255, 255, 0.16)'];
    g.stroke();
  }
  const y0 = p.contrast ? y : y - r * 0.05;
  [g.lineWidth, g.strokeStyle, g.fillStyle, g.globalAlpha] = [Math.max(0.9, r * 0.1), c.ring[owner], c.ring[owner], p.contrast ? 1 : 0.85];
  if (owner === 2) {
    circle(g, x, y0, r * 0.26);
    g.fill();
  } else
    for (const k of owner === 0 ? [0.5] : [0.56, 0.26]) {
      circle(g, x, y0, r * k);
      g.stroke();
    }
  g.restore();
}

function contact(g: G, x: number, y: number, r: number, p: Paint, raised = false) {
  g.save();
  circle(g, x, y + r * 0.09, r * 0.98);
  g.shadowColor = 'rgba(22, 10, 3, 0.72)';
  g.shadowBlur = r * (raised ? 0.43 : 0.21) * p.scale;
  g.shadowOffsetX = r * (raised ? 0.18 : 0.07) * p.scale;
  g.shadowOffsetY = r * (raised ? 0.32 : 0.14) * p.scale;
  g.fillStyle = '#24140b';
  g.fill();
  g.restore();
}

function peg(g: G, x: number, y: number, r: number, p: Paint): void {
  const c = palette(p);
  if (p.contrast) {
    circle(g, x, y, r);
    g.fillStyle = c.line;
    g.fill();
    return;
  }
  g.save();
  [g.shadowColor, g.shadowBlur, g.shadowOffsetX, g.shadowOffsetY] = ['rgba(0, 0, 0, 0.6)', r * 1.6 * p.scale, r * 0.5 * p.scale, r * 0.9 * p.scale];
  circle(g, x, y, r);
  g.fillStyle = '#20242a';
  g.fill();
  g.restore();
  contact(g, x, y, r, p);
  const top = g.createRadialGradient(x - r * 0.35, y - r * 0.4, 0, x, y, r);
  top.addColorStop(0, '#fffef5');
  top.addColorStop(0.25, '#ffe790');
  top.addColorStop(0.55, '#b98a3c');
  top.addColorStop(0.8, '#643109');
  top.addColorStop(1, '#ffcc70');
  circle(g, x, y - r * 0.38, r * 0.88);
  g.fillStyle = top;
  g.fill();
  bevel(g, x, y - r * 0.38, r * 0.88, r * 0.19);
  circle(g, x - r * 0.38, y - r * 0.69, r * 0.22);
  g.fillStyle = '#fffce8';
  g.fill();
}

export const art = (maple: string): TableArt<CrokinoleScene> => ({
  surface: { material: 'felt', tint: '#12382b' },

  board(g, s, p) {
    const c = palette(p);
    const { x, y, k } = s.board;
    const at = (r: number) => circle(g, x, y, r * k);
    // The rim, with its shadow on the table.
    g.save();
    if (!p.contrast) [g.shadowColor, g.shadowBlur, g.shadowOffsetX, g.shadowOffsetY] = ['rgba(0, 0, 0, 0.6)', 30 * p.scale, 5 * p.scale, 14 * p.scale];
    at(RIM);
    g.fillStyle = p.contrast ? c.board : '#3b2214';
    g.fill();
    g.restore();
    at(RIM);
    g.fillStyle = p.material('walnut', p.contrast ? c.board : '#4d2d1b');
    g.fill();
    const lamp = g.createLinearGradient(x - RIM * k, y - RIM * k, x + RIM * k, y + RIM * k);
    lamp.addColorStop(0, 'rgba(255, 228, 184, 0.55)');
    lamp.addColorStop(0.5, 'rgba(255, 228, 184, 0.06)');
    lamp.addColorStop(1, 'rgba(0, 0, 0, 0.5)');
    at(RIM - 60);
    [g.lineWidth, g.strokeStyle] = [p.contrast ? 2 : Math.max(1.2, 110 * k), p.contrast ? c.line : lamp];
    g.stroke();
    // The ditch lies lower: its near wall is in shadow.
    at(14_560);
    g.fillStyle = c.ditch;
    g.fill();
    if (!p.contrast) {
      const deep = g.createRadialGradient(x, y, RING.edge * k, x, y, 14_560 * k);
      g.fillStyle = finish(deep, '#0e0704', '#351a10', '#663a20', '#522a16', '#1a0c06', '#351a0e', '#160905');
      g.fill();
      bevel(g, x, y, 14590 * k, 185 * k, true);
      bevel(g, x, y, 15150 * k, 185 * k);
      at(14860);
      g.strokeStyle = '#d59450';
      g.lineWidth = 42 * k;
      g.stroke();
    } else {
      [g.lineWidth, g.strokeStyle] = [1.5, c.line];
      g.stroke();
    }
    // The playing surface.
    g.save();
    if (!p.contrast) [g.shadowColor, g.shadowBlur, g.shadowOffsetX, g.shadowOffsetY] = ['rgba(0, 0, 0, 0.7)', 9 * p.scale, 2 * p.scale, 4 * p.scale];
    at(RING.edge);
    g.fillStyle = c.board;
    g.fill();
    g.restore();
    at(RING.edge);
    g.fillStyle = veneer(g, p, maple, { material: 'oak', tint: c.board, size: 2 * RING.edge * k });
    g.fill();
    if (!p.contrast) {
      const wax = g.createRadialGradient(x - 5000 * k, y - 6000 * k, 0, x, y, RING.edge * k);
      wax.addColorStop(0, '#fff6d569');
      wax.addColorStop(0.6, '#ec9e421c');
      wax.addColorStop(1, '#6d310d7a');
      // A narrow reflection across the grain, within the broad pool of lamplight.
      const sheen = g.createLinearGradient(x - 9700 * k, y - 6900 * k, x + 8000 * k, y + 8400 * k);
      sheen.addColorStop(0, 'rgba(255,244,207,0)');
      sheen.addColorStop(0.31, 'rgba(255,244,207,0.15)');
      sheen.addColorStop(0.46, 'rgba(255,244,207,0.03)');
      sheen.addColorStop(0.53, 'rgba(255,244,207,0.07)');
      sheen.addColorStop(0.72, 'rgba(255,244,207,0)');
      g.fillStyle = sheen;
      g.fill();
      g.fillStyle = wax;
      g.fill();
      // Fine circular tool marks catch the lamp across the maple grain.
      for (let i = 1; i < 94; i++) {
        at(137 * i);
        g.strokeStyle = i % 3 ? '#fff5d310' : '#8d471208';
        g.lineWidth = (24 + (i * 19) % 43) * k;
        g.stroke();
      }
      bevel(g, x, y, 12905 * k, 180 * k);
      at(12560);
      g.strokeStyle = '#6a341a99';
      g.lineWidth = 48 * k;
      g.stroke();
    }
    // Your quarter of the outer line is where your discs start.
    g.strokeStyle = c.line;
    const thin = Math.max(1, 70 * k);
    g.lineWidth = thin;
    for (const r of [RING.fifteen, RING.ten, RING.five]) {
      at(r);
      g.stroke();
    }
    g.beginPath();
    for (const a of [45, 135, 225, 315]) {
      const [cos, sin] = [Math.cos((a * Math.PI) / 180), Math.sin((a * Math.PI) / 180)];
      g.moveTo(x + RING.fifteen * k * cos, y + RING.fifteen * k * sin);
      g.lineTo(x + RING.five * k * cos, y + RING.five * k * sin);
    }
    g.stroke();
    // What each ring is worth, printed small and facing you.
    [g.fillStyle, g.textAlign, g.textBaseline] = [c.line, 'center', 'middle'];
    g.font = `700 ${Math.round(Math.max(9, 760 * k))}px Georgia, serif`;
    if (!p.contrast) g.globalAlpha = 0.72;
    for (const [words, r] of [['15', 2500], ['10', 6000], ['5', 10_000]] as const) g.fillText(words, x + r * k * 0.39, y + r * k * 0.92);
    g.globalAlpha = 1;
    // The hole.
    at(HOLE);
    if (p.contrast) {
      g.fillStyle = c.line;
      g.fill();
    } else {
      const cup = g.createRadialGradient(x + 180 * k, y + 220 * k, 0, x, y, HOLE * k);
      cup.addColorStop(0, '#26130c');
      cup.addColorStop(0.7, '#090503');
      cup.addColorStop(1, '#48220d');
      g.fillStyle = cup;
      g.fill();
      bevel(g, x, y, HOLE * k, 128 * k, true);
      at(HOLE + 147);
      g.lineWidth = 45 * k;
      g.strokeStyle = '#4c220b';
      g.stroke();
    }
    for (const q of PEGS) {
      const to = placeOf(s.board, q);
      peg(g, to.x, to.y, PEG * k, p);
    }
  },
  boardKey: (s) => `${s.width}:${s.board.face % 9000}`,

  piece(g, t, p) {
    const c = palette(p);
    if (t.kind === 'hole') return;
    if (t.kind === 'disc') {
      const r = t.w / 2;
      if (t.lies === 'hole') {
        // Down in the cup, out of the lamp.
        crokinoleDisc(g, r, r + r * 0.12, r * 0.58, t.owner, p);
        if (!p.contrast) {
          circle(g, r, r, r * 0.76);
          g.fillStyle = 'rgba(10, 4, 0, 0.42)';
          g.fill();
        }
        return;
      }
      crokinoleDisc(g, r, r, r, t.owner, p, t.raised);
      if (t.lies === 'ditch' && !p.contrast) {
        circle(g, r, r, r);
        g.fillStyle = 'rgba(8, 4, 0, 0.38)';
        g.fill();
      }
      if (!t.mark) return;
      const colour = t.mark === 'ready' ? (p.contrast ? HC_MARK.chosen : '#ffcf5c') : p.contrast ? c.line : 'rgba(255, 244, 214, 0.8)';
      if (p.contrast) {
        circle(g, r, r, r * 1.22);
        [g.lineWidth, g.strokeStyle] = [Math.max(4, r * 0.34), t.mark === 'ready' ? HC_MARK.halo : c.board];
        g.stroke();
      }
      circle(g, r, r, r * (t.mark === 'ready' ? 1.2 : 1.12));
      [g.lineWidth, g.strokeStyle] = [Math.max(1.4, r * (t.mark === 'ready' ? 0.18 : 0.09)), colour];
      if (t.mark === 'last') g.setLineDash([r * 0.3, r * 0.24]);
      g.stroke();
      g.setLineDash([]);
      return;
    }
    const small = t.h < 60;
    g.beginPath();
    g.roundRect(0, 0, t.w, t.h, 12);
    g.fillStyle = p.contrast ? c.board : 'rgba(8, 20, 15, 0.62)';
    g.fill();
    [g.lineWidth, g.strokeStyle] = [1.5, p.contrast ? c.line : 'rgba(225, 240, 228, 0.22)'];
    g.stroke();
    if (t.active) outline(g, t.w, t.h, { radius: 12, state: 'chosen' }, p);
    crokinoleDisc(g, small ? 18 : t.h < 80 ? 25 : 32, small ? t.h * 0.72 : t.h / 2, small ? 8 : t.h < 80 ? 14 : 18, t.owner, p);
  },

  look: (t: Thing) => (t.kind === 'disc' ? `disc:${t.raised}:${t.w}:${t.owner}:${t.lies === 'hole' || t.lies === 'ditch' ? t.lies : ''}:${t.mark}` : t.kind === 'seat' ? `seat:${t.w}x${t.h}:${t.owner}:${t.active}` : 'hole'),
  height: (t) => (t.kind === 'disc' ? (t.lies === 'hole' ? 0 : 1.2) : 0),
  cut: (t) => t.kind === 'disc',

  moments(next, prev, fx) {
    const was = new Map(prev.items.map((t) => [t.id, t]));
    const sunk = next.items.filter((t) => t.kind === 'disc' && t.lies === 'hole' && (was.get(t.id) as { lies?: string } | undefined)?.lies !== 'hole');
    if (!sunk.length) return;
    fx.ring('hole', { colour: '#ffe2a0', radius: 3000 * next.board.k });
    fx.rise('hole', '20', { size: next.narrow ? 24 : 34 });
  },
});
