// Chess's look: a board of maple and walnut in a dark frame, turned wooden men, and a paper score sheet. Painted once here; the Kit draws it on
// both renderers, moves the men and casts their shadows.
import { chessman, darker, frame, lighter, outline, squareMark, veneer, type G, type Paint, type TableArt } from '@boardgamecommons/presentation';
import { chessmen } from '@boardgamecommons/presentation/men/chess';
import { maple, walnut } from '@boardgamecommons/presentation/woods';
import type { ChessScene } from './model.ts';

const plaque = (g: G, w: number, h: number, r: number, p: Paint, tint: string) => {
  g.beginPath();
  g.roundRect(0, 0, w, h, r);
  g.fillStyle = p.contrast ? '#ffffff' : p.material('oak', tint);
  g.fill();
  [g.lineWidth, g.strokeStyle] = [p.contrast ? 2 : 1.5, p.contrast ? '#000000' : lighter(tint, 0.5)];
  g.stroke();
  if (p.contrast) return;
  g.beginPath();
  g.roundRect(4, 4, w - 8, h - 8, r * 0.7);
  [g.lineWidth, g.strokeStyle] = [1, darker(tint, 0.45)];
  g.stroke();
};

export const art: TableArt<ChessScene> = {
  surface: { material: 'felt', tint: '#17463a' },

  board(g, s, p) {
    const { x, y, size, cell } = s.board;
    const narrow = s.width === 420;
    const rim = narrow ? 6 : 28;
    for (let i = 0; i < 64; i++) {
      const dark = (i + (i >> 3)) % 2 === 1;
      const [cx, cy] = [x + (i % 8) * cell, y + (i >> 3) * cell];
      g.fillStyle = p.contrast ? (dark ? '#6a6a6a' : '#d8d8d8') : veneer(g, p, dark ? walnut : maple, { material: dark ? 'walnut' : 'oak', tint: dark ? '#7d5236' : '#dfba87', size: 400 });
      g.fillRect(cx, cy, cell + 0.5, cell + 0.5);
      if (dark && !p.contrast) (g.fillStyle = 'rgba(196, 138, 92, 0.28)'), g.fillRect(cx, cy, cell, cell);
      if (!narrow) continue;
      // On a phone the frame is too thin for letters, so they are printed in the squares along two edges.
      const [col, row] = [i % 8, i >> 3];
      g.fillStyle = p.contrast ? (dark ? '#ffffff' : '#000000') : dark ? '#f6e6c8' : '#4a2f1a';
      g.font = '600 10px system-ui, sans-serif';
      [g.textBaseline, g.textAlign] = ['alphabetic', 'right'];
      if (row === 7) g.fillText('abcdefgh'[s.turned ? 7 - col : col], cx + cell - 3, cy + cell - 3);
      [g.textBaseline, g.textAlign] = ['top', 'left'];
      if (col === 0) g.fillText(String(s.turned ? row + 1 : 8 - row), cx + 3, cy + 3);
    }
    frame(g, x - rim, y - rim, size + rim * 2, size + rim * 2, { width: rim, radius: rim * 0.6, material: 'walnut', tint: '#4a2e1e' }, p);
  },
  boardKey: (s) => `${s.width}:${s.turned}`,

  piece(g, t, p) {
    if (t.kind === 'mark') return squareMark(g, t.w, t.h, t.mark, p);
    if (t.kind === 'square') return;
    if (t.kind === 'man' && t.dim && !p.contrast) g.globalAlpha = 0.78;
    if (t.kind === 'man') return chessman(g, t.w, t.h, { kind: t.as, shade: t.shade, pictures: chessmen }, p);
    if (t.kind === 'sheet') {
      g.fillStyle = p.contrast ? '#ffffff' : '#f3e9d2';
      g.fillRect(0, 0, t.w, t.h);
      [g.lineWidth, g.strokeStyle] = p.contrast ? [2, '#000000'] : [1, '#cdbb97'];
      g.strokeRect(0, 0, t.w, t.h);
      g.beginPath();
      for (const x of [43, 125]) (g.moveTo(x, 8), g.lineTo(x, t.h - 8));
      g.stroke();
    } else if (t.kind === 'choice') {
      // White men on dark wood, black ones on light.
      plaque(g, t.w, t.h, 12, p, t.shade === 'white' ? '#7a4d31' : '#e8d3ab');
      if (t.selected) outline(g, t.w, t.h, { radius: 12, state: 'chosen' }, p);
      g.translate(t.w * -0.1, t.h * -0.1);
      chessman(g, t.w * 1.2, t.h * 1.2, { kind: t.as, shade: t.shade, pictures: chessmen }, p);
    } else if (t.kind === 'tag') {
      g.save();
      g.globalAlpha = t.can ? 1 : 0.5;
      plaque(g, t.w, t.h, 10, p, '#e2bd84');
      g.restore();
      if (t.selected) outline(g, t.w, t.h, { radius: 10, state: 'chosen' }, p);
    } else {
      g.beginPath();
      g.roundRect(0, 0, t.w, t.h, 14);
      g.fillStyle = p.contrast ? (p.dark ? '#000000' : '#ffffff') : 'rgba(20, 12, 8, 0.55)';
      g.fill();
      [g.lineWidth, g.strokeStyle] = [1.5, p.contrast ? (p.dark ? '#ffffff' : '#000000') : 'rgba(255, 235, 205, 0.22)'];
      g.stroke();
      if (t.active) outline(g, t.w, t.h, { radius: 14, state: 'chosen' }, p);
      const size = t.h < 90 ? 50 : 72;
      g.translate((t.h < 90 ? 26 : 38) - size / 2, t.h / 2 - size / 2);
      chessman(g, size, size, { kind: 'pawn', shade: t.shade, pictures: chessmen }, p);
    }
  },

  look: (t) =>
    t.kind === 'man' ? `man:${t.dim}:${t.as}:${t.shade}:${t.w}`
    : t.kind === 'mark' ? `mark:${t.mark}:${t.w}`
    : t.kind === 'choice' ? `choice:${t.as}:${t.shade}:${t.w}:${t.selected}`
    : t.kind === 'seat' ? `seat:${t.shade}:${t.w}:${t.active}`
    : t.kind === 'tag' ? `tag:${t.w}:${t.can}:${t.selected}`
    : t.kind,
  height: (t) => (t.kind === 'man' ? 1.6 : t.kind === 'choice' ? 3 : t.kind === 'tag' || t.kind === 'sheet' ? 1 : 0),
  cut: (t) => t.kind === 'man',

  moments(next, prev, fx) {
    const standing = (s: ChessScene) => new Map(s.items.flatMap((t) => (t.kind === 'man' ? [[t.id, t] as const] : [])));
    const [now, was] = [standing(next), standing(prev)];
    const to = next.items.find((t) => t.kind === 'mark' && t.mark === 'to');
    const before = prev.items.find((t) => t.kind === 'mark' && t.mark === 'to');
    if (!to || to.id === before?.id) return;
    for (const [id, t] of now) {
      const then = was.get(id);
      if (t.kind === 'man' && then?.kind === 'man' && then.as !== t.as) return fx.burst(to.id, { colour: '#ffcf5c', count: 26, reach: next.board.cell * 1.6 });
      // It has gone to a tray, which holds smaller men.
      if (then && t.w < then.w) return fx.ring(to.id, { colour: '#ffe3ae', radius: next.board.cell });
    }
  },
};
