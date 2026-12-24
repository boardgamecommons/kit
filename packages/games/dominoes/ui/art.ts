// The look of Dominoes: ivory tiles with brass pins on a café table of dark walnut, their backs green, and a boneyard pushed to one side.
import { domino, outline, tile, type G, type Paint, type TableArt } from '@boardgamecommons/presentation';
import type { DominoScene, Thing } from './model.ts';

/** Where the tiles of the boneyard lie, as shares of its box, with their turn in degrees. */
const HEAP = [[0.2, 0.3, -24], [0.46, 0.24, 12], [0.76, 0.28, -8], [0.22, 0.72, 15], [0.8, 0.72, 24], [0.52, 0.7, -17], [0.5, 0.48, 4]] as const;

/** Lit, and in shade: a green that stands out from the walnut. */
const BACK = ['#3f9e78', '#22654b'] as const;

/** Another player's tiles, standing on edge with their backs to you. */
function backs(g: G, { rack: r, tiles }: Thing & { kind: 'seat' }, p: Paint): void {
  const w = Math.min(r.h * 0.5, r.w / tiles);
  for (let i = 0; i < tiles; i++) {
    g.save();
    g.translate(r.x + (r.middle ? (r.w - w * tiles) / 2 : 0) + i * w, r.y);
    domino(g, w - Math.min(3, w * 0.12), r.h, null, p, BACK);
    g.restore();
  }
}

export const art: TableArt<DominoScene> = {
  surface: { material: 'walnut', tint: '#3d2a1e' },
  board(g, s, p) {
    if (p.contrast) return;
    // Light pools on the middle of the table, where the line grows.
    const { x, y, w, h } = s.cloth;
    g.save();
    g.translate(x + w / 2, y + h / 2);
    g.scale(1, h / w);
    const light = g.createRadialGradient(0, 0, 0, 0, 0, w * 0.62);
    light.addColorStop(0, 'rgba(255, 214, 150, 0.16)');
    light.addColorStop(1, 'rgba(255, 214, 150, 0)');
    g.fillStyle = light;
    g.fillRect(-w, -w, w * 2, w * 2);
    g.restore();
  },
  boardKey: (s) => `${s.width}:${s.cloth.y}:${s.cloth.h}`,

  piece(g, t, p) {
    const ink = p.dark ? '#ffffff' : '#000000';
    if (t.kind === 'domino') {
      domino(g, t.w, t.h, t.ends, p, BACK);
      const radius = Math.min(t.w, t.h) * 0.14;
      if (t.shade) {
        g.beginPath();
        g.roundRect(0, 0, t.w, t.h, radius);
        g.fillStyle = p.contrast ? 'rgba(128, 128, 128, 0.55)' : 'rgba(40, 24, 12, 0.42)';
        g.fill();
      } else if (t.selected) outline(g, t.w, t.h, { radius, state: 'chosen' }, p);
      else if (t.moveIndex !== undefined && p.contrast) outline(g, t.w, t.h, { radius, state: 'legal' }, p);
    } else if (t.kind === 'seat') {
      g.beginPath();
      g.roundRect(0, 0, t.w, t.h, 12);
      g.fillStyle = p.contrast ? (p.dark ? '#000000' : '#ffffff') : 'rgba(0, 0, 0, 0.3)';
      g.fill();
      if (t.active) outline(g, t.w, t.h, { radius: 12, state: 'chosen' }, p);
      else if (p.contrast) [g.lineWidth, g.strokeStyle] = [2, ink], g.stroke();
      if (t.tiles) backs(g, t, p);
    } else if (t.kind === 'yard') {
      const short = t.h * 0.32;
      HEAP.slice(0, t.count).forEach(([x, y, turn]) => {
        g.save();
        g.translate(x * t.w, y * t.h);
        g.rotate((turn * Math.PI) / 180);
        g.translate(-short, -short / 2);
        domino(g, short * 2, short, null, p, BACK);
        g.restore();
      });
      if (t.selected || t.moveIndex !== undefined) outline(g, t.w, t.h, { radius: 12, state: t.selected ? 'chosen' : 'legal' }, p);
    } else if (t.kind === 'pass') {
      tile(g, t.w, t.h - 4, { colour: p.contrast ? '#ffffff' : '#d9b56a', radius: 10, side: 4 }, p);
      outline(g, t.w, t.h - 4, { radius: 10, state: t.selected ? 'chosen' : 'legal' }, p);
    } else if (t.kind === 'end') {
      const { x, y, w, h } = t.spot;
      g.save();
      g.translate(x, y);
      g.beginPath();
      g.roundRect(0, 0, w, h, Math.min(w, h) * 0.14);
      g.fillStyle = p.contrast ? 'transparent' : 'rgba(255, 240, 200, 0.22)';
      g.fill();
      if (p.contrast) [g.lineWidth, g.strokeStyle] = [2, ink], g.stroke();
      outline(g, w, h, { radius: Math.min(w, h) * 0.14, state: t.selected ? 'chosen' : 'legal' }, p);
      g.restore();
    }
  },
  look(t) {
    if (t.kind === 'domino') return `domino:${t.w}:${t.h}:${t.ends}:${t.shade}:${Boolean(t.selected)}:${t.moveIndex !== undefined}`;
    if (t.kind === 'seat') return `seat:${t.w}:${t.h}:${t.tiles}:${t.active}`;
    if (t.kind === 'end') return `end:${JSON.stringify(t.spot)}:${Boolean(t.selected)}`;
    return `${t.kind}:${t.w}:${t.h}:${t.kind === 'yard' ? Math.min(t.count, HEAP.length) : ''}:${Boolean(t.selected)}:${t.moveIndex !== undefined}`;
  },
  height: (t) => (t.kind === 'domino' ? 1.6 : t.kind === 'pass' ? 2 : 0),

  moments(next, prev, fx) {
    for (const [side, { score, at }] of Object.entries(next.shown)) {
      const more = score - (prev.shown[side]?.score ?? score);
      if (more > 0) fx.rise(at, `+${more}`, { colour: '#fff1c4', size: next.width < next.height ? 30 : 44 });
    }
  },
};
