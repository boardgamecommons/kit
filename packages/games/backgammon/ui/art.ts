// Backgammon's look: an emerald felt board in a walnut case, points inlaid in pale oak and deep green, and turned checkers in bone and red
// lacquer. Painted once here; the Kit draws it on both renderers, moves the checkers, rolls the dice and casts their shadows.
import { contour, darker, die, frame, HC_MARK, lighter, outline, type G, type Paint, type TableArt } from '@boardgamecommons/presentation';
import type { Side } from '../src/index.ts';
import type { Box } from './layout.ts';
import { COLOURS, type BackgammonScene, type Thing } from './model.ts';

const palette = (p: Paint) => (p.contrast ? (p.dark ? COLOURS.dark : COLOURS.light) : COLOURS.table);
const BRASS = '#e2bd74';

const circle = (g: G, x: number, y: number, r: number) => {
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
};

/** A checker: White has one turned ring and Red two, so neither leans on colour alone. */
export function checker(g: G, x: number, y: number, r: number, owner: Side, p: Paint): void {
  const c = palette(p);
  const [face, line] = [c.man[owner], c.line[owner]];
  g.save();
  circle(g, x, y, r);
  if (p.contrast) g.fillStyle = face;
  else {
    const lit = g.createLinearGradient(x - r * 0.6, y - r, x + r * 0.5, y + r);
    lit.addColorStop(0, lighter(face, owner ? 0.22 : 0.6));
    lit.addColorStop(0.5, face);
    lit.addColorStop(1, darker(face, owner ? 0.42 : 0.2));
    g.fillStyle = lit;
  }
  g.fill();
  circle(g, x, y, r * 0.96);
  [g.lineWidth, g.strokeStyle] = [Math.max(1.4, r * (p.contrast ? 0.1 : 0.06)), line];
  g.stroke();
  for (const k of owner ? [0.7, 0.46] : [0.62]) {
    circle(g, x, y, r * k);
    [g.lineWidth, g.globalAlpha] = [r * (p.contrast ? 0.08 : 0.06), p.contrast ? 1 : 0.6];
    g.stroke();
  }
  if (!p.contrast) {
    // The dished middle holds a little shade at its upper lip.
    circle(g, x, y, r * (owner ? 0.43 : 0.58));
    const dish = g.createLinearGradient(x, y - r * 0.6, x, y + r * 0.6);
    dish.addColorStop(0, 'rgba(0, 0, 0, 0.2)');
    dish.addColorStop(1, 'rgba(255, 255, 255, 0.16)');
    [g.fillStyle, g.globalAlpha] = [dish, 1];
    g.fill();
  }
  g.restore();
}

/** One point of the board: a long triangle with its foot on the frame. */
function spear(g: G, b: Box, reach: number, foot: 'top' | 'bottom' | 'left' | 'right'): void {
  const { x, y, w, h } = b;
  const inset = Math.min(w, h) * 0.05;
  g.beginPath();
  if (foot === 'bottom') g.moveTo(x + inset, y + h), g.lineTo(x + w / 2, y + h - reach), g.lineTo(x + w - inset, y + h);
  else if (foot === 'top') g.moveTo(x + inset, y), g.lineTo(x + w / 2, y + reach), g.lineTo(x + w - inset, y);
  else if (foot === 'right') g.moveTo(x + w, y + inset), g.lineTo(x + w - reach, y + h / 2), g.lineTo(x + w, y + h - inset);
  else g.moveTo(x, y + inset), g.lineTo(x + reach, y + h / 2), g.lineTo(x, y + h - inset);
  g.closePath();
}

const plank = (g: G, b: Box, tint: string, p: Paint) => {
  g.fillStyle = p.contrast ? palette(p).felt : p.material('walnut', tint);
  g.fillRect(b.x, b.y, b.w, b.h);
};

export const art: TableArt<BackgammonScene> = {
  surface: { material: 'slate', tint: '#1b2324' },

  board(g, s, p) {
    const l = s.layout;
    const { board, rim } = l;
    const c = palette(p);
    plank(g, board, '#4a2c1c', p);
    for (const half of l.halves) {
      g.fillStyle = p.contrast ? c.felt : p.material('felt', c.felt);
      g.fillRect(half.x, half.y, half.w, half.h);
    }
    for (let at = 1; at <= 24; at++) {
      const near = at <= 12;
      spear(g, l.box(at), l.reach, l.narrow ? (near ? 'right' : 'left') : near ? 'bottom' : 'top');
      const colour = c.points[at % 2];
      g.fillStyle = p.contrast ? colour : p.material(at % 2 ? 'felt' : 'oak', colour);
      g.fill();
      [g.lineWidth, g.strokeStyle, g.lineJoin] = [p.contrast ? 2 : 1.25, p.contrast ? c.line[p.dark ? 1 : 0] : at % 2 ? 'rgba(226, 189, 116, 0.6)' : 'rgba(60, 34, 14, 0.55)', 'round'];
      g.stroke();
    }
    // The felt sits below the wood round it.
    for (const half of l.halves) {
      if (!p.contrast) {
        g.save();
        g.beginPath();
        g.rect(half.x, half.y, half.w, half.h);
        g.clip();
        [g.shadowColor, g.shadowBlur, g.shadowOffsetY, g.lineWidth, g.strokeStyle] = ['rgba(0, 0, 0, 0.7)', 12 * p.scale, 3 * p.scale, 6, '#1a0f08'];
        g.strokeRect(half.x - 3, half.y - 3, half.w + 6, half.h + 6);
        g.restore();
      }
      [g.lineWidth, g.strokeStyle] = [p.contrast ? 2.5 : 1.5, p.contrast ? c.line[p.dark ? 1 : 0] : 'rgba(226, 189, 116, 0.5)'];
      g.strokeRect(half.x, half.y, half.w, half.h);
    }
    // Two trays at the home end, one for each player.
    const pad = l.narrow ? 3 : 4;
    for (const who of ['you', 'rival'] as const) {
      const t = l.box(0, who);
      g.beginPath();
      g.roundRect(t.x + pad, t.y + pad, t.w - pad * 2, t.h - pad * 2, 6);
      g.fillStyle = p.contrast ? c.felt : 'rgba(12, 6, 3, 0.5)';
      g.fill();
      [g.lineWidth, g.strokeStyle] = [p.contrast ? 2 : 1, p.contrast ? c.line[p.dark ? 1 : 0] : 'rgba(255, 225, 180, 0.22)'];
      g.stroke();
    }
    frame(g, board.x - rim, board.y - rim, board.w + rim * 2, board.h + rim * 2, { width: rim, radius: rim * 0.7, material: 'walnut', tint: '#5b3a26' }, p);
  },
  boardKey: (s) => String(s.width),

  piece(g, t, p) {
    const c = palette(p);
    if (t.kind === 'point') {
      if (!t.spot) return;
      // Where the checker you hold would lie.
      const { w, h, slab } = t.spot;
      const [x, y] = [t.spot.x - t.x, t.spot.y - t.y];
      g.beginPath();
      if (slab) g.roundRect(x, y, w, h, 4);
      else g.arc(x + w / 2, y + h / 2, w / 2 - 3, 0, Math.PI * 2);
      if (!p.contrast) {
        g.fillStyle = 'rgba(255, 224, 150, 0.3)';
        g.fill();
      }
      if (p.contrast) {
        [g.lineWidth, g.strokeStyle] = [9, HC_MARK.halo];
        g.stroke();
      }
      [g.lineWidth, g.strokeStyle] = [p.contrast ? 5 : 3.5, p.contrast ? HC_MARK.legal : '#ffe09a'];
      g.stroke();
    } else if (t.kind === 'man') {
      const r = t.w / 2;
      if (t.selected) {
        circle(g, r, r, r);
        contour(g, 'chosen', p);
      } else if (t.open) {
        // A thin line round every checker that can move.
        circle(g, r, r, r + 1.5);
        [g.lineWidth, g.strokeStyle] = [p.contrast ? 7 : 3, p.contrast ? HC_MARK.halo : '#ffe09a'];
        g.stroke();
        if (p.contrast) ([g.lineWidth, g.strokeStyle] = [3.5, HC_MARK.legal]), g.stroke();
      }
      checker(g, r, r, r - 0.5, t.owner, p);
      if (t.last) {
        circle(g, r, r, r * 0.17);
        g.fillStyle = c.line[t.owner];
        g.fill();
      }
    } else if (t.kind === 'slab') {
      const face = c.man[t.owner];
      g.beginPath();
      g.roundRect(0, 0, t.w, t.h, 3.5);
      if (p.contrast) g.fillStyle = face;
      else {
        const lit = t.upright ? g.createLinearGradient(0, 0, t.w, 0) : g.createLinearGradient(0, 0, 0, t.h);
        lit.addColorStop(0, lighter(face, 0.35));
        lit.addColorStop(0.4, face);
        lit.addColorStop(1, darker(face, 0.35));
        g.fillStyle = lit;
      }
      g.fill();
      [g.lineWidth, g.strokeStyle] = [p.contrast ? 2 : 1, c.line[t.owner]];
      g.stroke();
    } else if (t.kind === 'die') {
      if (t.selected || t.can) outline(g, t.w, t.h, { radius: t.w * 0.2, state: t.selected ? 'chosen' : 'legal' }, p);
      g.globalAlpha = t.spent ? (p.contrast ? 0.55 : 0.5) : 1;
      die(g, t.w, t.h, { face: t.face ?? 0, colour: t.owner ? (p.contrast ? '#000000' : '#8a241d') : p.contrast ? '#ffffff' : undefined, ink: t.owner ? '#fff3e6' : p.contrast ? '#000000' : undefined }, p);
    } else if (t.kind === 'cube') {
      if (t.selected || t.can) outline(g, t.w, t.h, { radius: t.w * 0.18, state: t.selected ? 'chosen' : 'legal' }, p);
      die(g, t.w, t.h, { face: t.value, faces: 64, colour: p.contrast ? '#ffffff' : '#e9ddc4' }, p);
    } else if (t.kind === 'tag') {
      if (t.selected) outline(g, t.w, t.h, { radius: 10, state: 'chosen' }, p);
      g.beginPath();
      g.roundRect(0, 0, t.w, t.h, 10);
      g.fillStyle = p.contrast ? '#ffffff' : p.material('oak', '#d9b27a');
      g.fill();
      [g.lineWidth, g.strokeStyle] = [p.contrast ? 3 : 1.5, p.contrast ? '#000000' : darker(BRASS, 0.55)];
      g.stroke();
    } else if (t.kind === 'seat') {
      g.beginPath();
      g.roundRect(0, 0, t.w, t.h, 12);
      g.fillStyle = p.contrast ? c.felt : 'rgba(10, 14, 14, 0.55)';
      g.fill();
      [g.lineWidth, g.strokeStyle] = [1.5, p.contrast ? c.line[p.dark ? 1 : 0] : 'rgba(255, 235, 205, 0.22)'];
      g.stroke();
      if (t.active) outline(g, t.w, t.h, { radius: 12, state: 'chosen' }, p);
      const small = t.h < 80;
      checker(g, small ? 19 : 28, small ? 20 : 30, small ? 11 : 15, t.owner, p);
    }
  },

  look: (t: Thing) => {
    if (t.kind === 'point') return t.spot ? `point:${t.w}:${t.spot.x - t.x}:${t.spot.y - t.y}:${t.spot.w}` : 'point';
    if (t.kind === 'man') return `man:${t.w}:${t.owner}:${t.last}:${Boolean(t.selected)}:${t.open}`;
    if (t.kind === 'slab') return `slab:${t.w}:${t.owner}`;
    if (t.kind === 'die') return `die:${t.w}:${t.owner}:${t.face}:${t.spent}:${t.can}:${Boolean(t.selected)}`;
    if (t.kind === 'cube') return `cube:${t.w}:${t.value}:${t.can}:${Boolean(t.selected)}`;
    if (t.kind === 'tag') return `tag:${t.w}:${Boolean(t.selected)}`;
    return t.kind === 'seat' ? `seat:${t.w}:${t.owner}:${t.active}` : t.kind;
  },
  height: (t) => ({ point: 0, felt: 0, seat: 0, slab: 0.6, man: 1.6, die: 3, cube: 3, tag: 1.5 })[t.kind],
  cut: (t) => t.kind === 'man',

  moments(next, prev, fx) {
    const at = (s: BackgammonScene, bar: string) => s.items.filter((i) => i.kind === 'man' && i.id.startsWith(bar)).length;
    for (const side of [0, 1] as const) {
      const off = (s: BackgammonScene) => s.items.filter((i) => i.kind === 'slab' && i.owner === side).length;
      if (off(next) > off(prev) && at(next, `man:${side}:`) === 0) fx.burst(`tray:${side}`, { count: 40, reach: 160 });
    }
    // A checker sent to the bar.
    const l = next.layout;
    const onBar = (s: BackgammonScene) => new Set(s.items.filter((i) => i.kind === 'man' && i.x + i.w / 2 > l.bar.x && i.x + i.w / 2 < l.bar.x + l.bar.w && i.y + i.h / 2 > l.bar.y && i.y + i.h / 2 < l.bar.y + l.bar.h).map((i) => i.id));
    const was = onBar(prev);
    if (prev.width === next.width) for (const id of onBar(next)) if (!was.has(id)) fx.ring(id, { colour: '#ffcf5c', radius: l.man * 1.4 });
  },
};
