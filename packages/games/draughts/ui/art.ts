// Draughts' look: a board of real maple and walnut in a walnut frame, on green cloth, with turned maple and ebony men. Painted once here;
// the Kit draws it on both renderers, moves the men and casts their shadows.
import { draughtsman, frame, HC_MARK, outline, squareMark, veneer, type G, type Paint, type TableArt } from '@boardgamecommons/presentation';
import { draughtsmen } from '@boardgamecommons/presentation/men/draughts';
import { maple, walnut } from '@boardgamecommons/presentation/woods';
import { xy } from '../src/board.ts';
import type { DraughtsScene, Mark } from './model.ts';

/** A man that has to take: a rounded ring, unlike every other mark. */
function must(g: G, w: number, p: Paint): void {
  const ring = (width: number, colour: string) => {
    g.beginPath();
    g.roundRect(w * 0.05, w * 0.05, w * 0.9, w * 0.9, w * 0.24);
    [g.lineWidth, g.strokeStyle] = [w * width, colour];
    g.stroke();
  };
  if (p.contrast) ring(0.11, HC_MARK.halo);
  else ring(0.08, 'rgba(48, 28, 10, 0.75)');
  ring(0.045, p.contrast ? HC_MARK.legal : '#ffcf5c');
}

export const art: TableArt<DraughtsScene> = {
  surface: { material: 'felt', tint: '#17463a' },
  boardKey: (s) => `${s.width}:${s.n}:${s.turned}`,
  board(g, s, p) {
    const { x, y, size, cell } = s.board;
    const rim = s.width === 420 ? 6 : 26;
    g.fillStyle = p.contrast ? '#d8d8d8' : veneer(g, p, maple, { material: 'oak', tint: '#dfba87', size: 400 });
    g.fillRect(x, y, size, size);
    const dark = (fill: string | CanvasPattern) => {
      g.fillStyle = fill;
      for (let i = 0; i < (s.n * s.n) / 2; i++) {
        const [cx, cy] = xy(s.n, i);
        g.fillRect(x + cx * cell, y + cy * cell, cell + 0.4, cell + 0.4);
      }
    };
    dark(p.contrast ? '#5a5a5a' : veneer(g, p, walnut, { material: 'walnut', tint: '#7d5236', size: 400 }));
    if (!p.contrast) dark('rgba(196, 138, 92, 0.22)');
    // The numbers draughts players write moves down with, printed in a corner that a man leaves clear.
    g.fillStyle = p.contrast ? '#ffffff' : 'rgba(255, 238, 208, 0.82)';
    g.font = `600 ${Math.max(10, cell * 0.17) * Math.min(p.textScale, 1.3)}px system-ui, sans-serif`;
    [g.textAlign, g.textBaseline] = ['left', 'top'];
    for (let i = 0; i < (s.n * s.n) / 2; i++) {
      const at = s.board.box(...xy(s.n, i));
      g.fillText(String(i + 1), at.x + cell * 0.04, at.y + cell * 0.04);
    }
    frame(g, x - rim, y - rim, size + rim * 2, size + rim * 2, { width: rim, radius: rim * 0.6, tint: '#5b3a26' }, p);
  },
  height: (i) => (i.kind === 'man' ? (i.crowned ? 3 : 2) : 0),
  cut: (i) => i.kind === 'man',
  look: (i) => (i.kind === 'man' ? `man:${i.dim}:${i.shade}:${i.crowned}:${i.w}` : i.kind === 'mark' ? `${i.mark}:${i.w}` : i.kind === 'seat' ? `seat:${i.w}:${i.owner}:${i.active}` : 'square'),
  piece(g, i, p) {
    if (i.kind === 'mark') return i.mark === 'must' ? must(g, i.w, p) : squareMark(g, i.w, i.h, i.mark as Exclude<Mark, 'must'>, p);
    if (i.kind === 'man' && i.dim && !p.contrast) g.globalAlpha = 0.78;
    if (i.kind === 'man') return draughtsman(g, i.w, i.h, { shade: i.shade, crowned: i.crowned, pictures: draughtsmen }, p);
    if (i.kind !== 'seat') return;
    g.beginPath();
    g.roundRect(0, 0, i.w, i.h, 14);
    g.fillStyle = p.contrast ? (p.dark ? '#000000' : '#ffffff') : 'rgba(20, 12, 8, 0.55)';
    g.fill();
    [g.lineWidth, g.strokeStyle] = [1.5, p.contrast ? (p.dark ? '#ffffff' : '#000000') : 'rgba(255, 235, 205, 0.22)'];
    g.stroke();
    if (i.active) outline(g, i.w, i.h, { radius: 14, state: 'chosen' }, p);
    const size = i.h < 90 ? 36 : 54;
    g.translate((i.h < 90 ? 26 : 38) - size / 2, (i.h - size) / 2);
    draughtsman(g, size, size, { shade: i.owner === 1 ? 'black' : 'white', pictures: draughtsmen }, p);
  },
  edge(g, i) {
    g.rect(0, 0, i.w, i.h);
  },
  moments(next, prev, fx) {
    const was = new Map(prev.items.flatMap((i) => (i.kind === 'man' ? [[i.id, i] as const] : [])));
    for (const i of next.items) {
      if (i.kind !== 'man') continue;
      const old = was.get(i.id);
      if (i.crowned && old && !old.crowned) fx.ring(i.id, { colour: '#ffcf5c', radius: next.board.cell }), fx.rise(i.id, 'King', { size: 26 });
      else if (i.gone && old && !old.gone) fx.ring({ x: old.x + old.w / 2, y: old.y + old.h / 2 }, { colour: '#fff3c9', radius: next.board.cell * 0.7 });
    }
  },
};
