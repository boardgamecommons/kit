// Chinese Chess's look: a thick board of pale wood with red-brown lines, a river across the middle with its name, and round wooden pieces.
// Painted once here; the Kit draws it on both renderers, moves the pieces and casts their shadows.
import { darker, lighter, outline, squareMark, veneer, xiangqiEdge, xiangqiPiece, type G, type Paint, type TableArt } from '@boardgamecommons/presentation';
import { xiangqiFaces, xiangqiRiver } from '@boardgamecommons/presentation/faces/xiangqi';
import { maple } from '@boardgamecommons/presentation/woods';
import type { XiangqiScene } from './model.ts';

const BOARD = '#d9a45c';

function slab(g: G, p: Paint, x: number, y: number, w: number, h: number, r: number, thick: number) {
  g.save();
  if (p.contrast) {
    g.beginPath();
    g.roundRect(x, y, w, h, r);
    [g.fillStyle, g.lineWidth, g.strokeStyle] = ['#d8d8d8', 2, p.dark ? '#ffffff' : '#000000'];
    g.fill();
    g.stroke();
    return g.restore();
  }
  g.save();
  [g.shadowColor, g.shadowBlur, g.shadowOffsetX, g.shadowOffsetY] = ['rgba(0, 0, 0, 0.55)', thick * 3 * p.scale, thick * 0.5 * p.scale, thick * 1.4 * p.scale];
  g.beginPath();
  g.roundRect(x, y, w, h + thick, r);
  g.fillStyle = darker(BOARD, 0.45);
  g.fill();
  g.restore();
  g.beginPath();
  g.roundRect(x, y, w, h, r);
  g.fillStyle = BOARD;
  g.fill();
  g.save();
  g.clip();
  g.globalAlpha = 0.55;
  g.fillStyle = veneer(g, p, maple, { material: 'oak', tint: BOARD, size: 460 });
  g.fillRect(x, y, w, h);
  g.globalAlpha = 1;
  const lit = g.createLinearGradient(x, y, x + w * 0.6, y + h);
  lit.addColorStop(0, 'rgba(255, 240, 200, 0.28)');
  lit.addColorStop(0.6, 'rgba(255, 220, 150, 0.04)');
  lit.addColorStop(1, 'rgba(90, 48, 10, 0.22)');
  g.fillStyle = lit;
  g.fillRect(x, y, w, h);
  g.restore();
  g.beginPath();
  g.roundRect(x + 0.8, y + 0.8, w - 1.6, h - 1.6, r);
  [g.lineWidth, g.strokeStyle] = [1.6, 'rgba(255, 244, 214, 0.5)'];
  g.stroke();
  g.restore();
}

const plaque = (g: G, w: number, h: number, r: number, p: Paint, tint: string) => {
  g.beginPath();
  g.roundRect(0, 0, w, h, r);
  g.fillStyle = p.contrast ? '#ffffff' : p.material('oak', tint);
  g.fill();
  [g.lineWidth, g.strokeStyle] = [p.contrast ? 2 : 1.5, p.contrast ? '#000000' : lighter(tint, 0.5)];
  g.stroke();
};

/** Where soldiers and cannons start, which every board marks. */
const POSTS = [[1, 2], [7, 2], [0, 3], [2, 3], [4, 3], [6, 3], [8, 3]].flatMap(([x, y]) => [[x, y], [x, 9 - y]]);

export const art: TableArt<XiangqiScene> = {
  surface: { material: 'felt', tint: '#17463a' },

  board(g, s, p) {
    const b = s.board;
    const { cell } = b;
    const narrow = s.width === 420;
    const rim = narrow ? 6 : 28;
    slab(g, p, b.x - rim, b.y - rim, b.size + rim * 2, b.tall + rim * 2, narrow ? 6 : 10, narrow ? 5 : 14);
    // The board looks the same from either side, so it is drawn as it lies.
    const at = (x: number, y: number): [number, number] => b.centre(s.turned ? 8 - x : x, s.turned ? 9 - y : y);
    const line = (x0: number, y0: number, x1: number, y1: number) => (g.moveTo(...at(x0, y0)), g.lineTo(...at(x1, y1)));
    const ink = p.contrast ? '#000000' : '#4a1f12';
    [g.strokeStyle, g.lineWidth, g.lineCap] = [ink, narrow ? 1.1 : 1.6, 'round'];
    g.beginPath();
    for (let y = 0; y < 10; y++) line(0, y, 8, y);
    // Only the two edges cross the river.
    for (let x = 0; x < 9; x++) x % 8 ? (line(x, 0, x, 4), line(x, 5, x, 9)) : line(x, 0, x, 9);
    for (const y of [0, 7]) line(3, y, 5, y + 2), line(5, y, 3, y + 2);
    for (const [x, y] of POSTS) {
      const [cx, cy] = at(x, y);
      const [gap, long] = [cell * 0.07, cell * 0.16];
      for (const dx of [-1, 1])
        for (const dy of [-1, 1]) {
          if (x + dx < 0 || x + dx > 8) continue;
          g.moveTo(cx + dx * (gap + long), cy + dy * gap);
          g.lineTo(cx + dx * gap, cy + dy * gap);
          g.lineTo(cx + dx * gap, cy + dy * (gap + long));
        }
    }
    g.stroke();
    // A second, heavier line round the outside.
    const [[x0, y0], [x1, y1]] = [at(0, 0), at(8, 9)];
    const out = cell * 0.09;
    g.lineWidth = narrow ? 1.8 : 3;
    g.strokeRect(x0 - out, y0 - out, x1 - x0 + out * 2, y1 - y0 + out * 2);
    // The river: its name reads from the left.
    const middle = (at(0, 4)[1] + at(0, 5)[1]) / 2;
    [1.3, 2.7, 5.3, 6.7].forEach((x, i) => {
      g.save();
      g.translate(at(x, 0)[0], middle);
      const k = (cell * 0.56) / 200;
      g.scale(k, k);
      [g.fillStyle, g.lineWidth] = [ink, 6];
      const cut = new Path2D(xiangqiRiver[i]);
      g.globalAlpha = p.contrast ? 1 : 0.8;
      g.fill(cut);
      g.stroke(cut);
      g.restore();
    });
  },
  boardKey: (s) => `${s.width}:${s.turned}`,

  piece(g, t, p) {
    if (t.kind === 'mark') return squareMark(g, t.w, t.h, t.mark, p, true);
    if (t.kind === 'point') return;
    if (t.kind === 'man') return xiangqiPiece(g, t.w, t.h, { kind: t.as, side: t.side, simple: t.simple, faces: xiangqiFaces, wood: maple }, p);
    if (t.kind === 'sheet') {
      g.fillStyle = p.contrast ? '#ffffff' : '#f3e9d2';
      g.fillRect(0, 0, t.w, t.h);
      [g.lineWidth, g.strokeStyle] = p.contrast ? [2, '#000000'] : [1, '#cdbb97'];
      g.strokeRect(0, 0, t.w, t.h);
      g.beginPath();
      for (const x of [43, 125]) (g.moveTo(x, 8), g.lineTo(x, t.h - 8));
      g.stroke();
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
      const size = t.h < 90 ? 40 : 58;
      g.translate((t.h < 90 ? 27 : 40) - size / 2, t.h / 2 - size / 2);
      xiangqiPiece(g, size, size, { kind: 'general', side: t.side, simple: t.simple, faces: xiangqiFaces, wood: maple }, p);
    }
  },

  look: (t) =>
    t.kind === 'man' ? `man:${t.as}:${t.side}:${t.simple}:${t.w}`
    : t.kind === 'mark' ? `mark:${t.mark}:${t.w}`
    : t.kind === 'seat' ? `seat:${t.side}:${t.simple}:${t.w}:${t.active}`
    : t.kind === 'tag' ? `tag:${t.w}:${t.can}:${t.selected}`
    : t.kind,
  height: (t) => (t.kind === 'man' ? 1.6 : t.kind === 'tag' || t.kind === 'sheet' ? 1 : 0),
  cut: (t) => t.kind === 'man',
  edge(g, t) {
    if (t.kind === 'man') return xiangqiEdge(g, t.w, t.h);
    g.beginPath();
    g.rect(0, 0, t.w, t.h);
  },

  moments(next, prev, fx) {
    const standing = (s: XiangqiScene) => new Map(s.items.flatMap((t) => (t.kind === 'man' ? [[t.id, t] as const] : [])));
    const [now, was] = [standing(next), standing(prev)];
    const to = next.items.find((t) => t.kind === 'mark' && t.mark === 'to');
    const before = prev.items.find((t) => t.kind === 'mark' && t.mark === 'to');
    if (!to || to.id === before?.id) return;
    // One has gone to a tray, which holds smaller pieces.
    for (const [id, t] of now) if ((was.get(id)?.w ?? 0) > t.w) return fx.ring(to.id, { colour: '#ffe3ae', radius: next.board.cell });
  },
};
