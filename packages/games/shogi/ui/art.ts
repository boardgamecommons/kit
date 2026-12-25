// Shogi's look: a thick board of pale wood with fine black lines, wedge-shaped pieces that point at the other player, and a small stand each for
// the pieces in hand. Painted once here; the Kit draws it on both renderers, moves the pieces and casts their shadows.
import { darker, lighter, outline, shogiEdge, shogiPiece, squareMark, veneer, type G, type Paint, type TableArt } from '@boardgamecommons/presentation';
import { shogiFaces } from '@boardgamecommons/presentation/faces/shogi';
import { maple } from '@boardgamecommons/presentation/woods';
import type { ShogiScene } from './model.ts';

const BOARD = '#e3b468';
const STAND = '#b9803f';

const wood = (g: G, p: Paint, tint: string, box: { x: number; y: number; w: number; h: number }, r: number, thick: number) => {
  const { x, y, w, h } = box;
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
  g.fillStyle = darker(tint, 0.42);
  g.fill();
  g.restore();
  g.beginPath();
  g.roundRect(x, y, w, h, r);
  g.fillStyle = tint;
  g.fill();
  g.save();
  g.clip();
  // The grain runs straight up the board, as in the best ones.
  g.globalAlpha = 0.5;
  g.fillStyle = veneer(g, p, maple, { material: 'oak', tint, size: 420 });
  g.fillRect(x, y, w, h);
  g.globalAlpha = 1;
  const lit = g.createLinearGradient(x, y, x + w * (w > h * 3 ? 1 : 0.6), y + h);
  lit.addColorStop(0, 'rgba(255, 240, 200, 0.28)');
  lit.addColorStop(0.6, 'rgba(255, 220, 150, 0.04)');
  lit.addColorStop(1, 'rgba(90, 48, 10, 0.2)');
  g.fillStyle = lit;
  g.fillRect(x, y, w, h);
  g.restore();
  g.beginPath();
  g.roundRect(x + 0.8, y + 0.8, w - 1.6, h - 1.6, r);
  [g.lineWidth, g.strokeStyle] = [1.6, 'rgba(255, 244, 214, 0.5)'];
  g.stroke();
  g.restore();
};

const plaque = (g: G, w: number, h: number, r: number, p: Paint, tint: string) => {
  g.beginPath();
  g.roundRect(0, 0, w, h, r);
  g.fillStyle = p.contrast ? '#ffffff' : p.material('oak', tint);
  g.fill();
  [g.lineWidth, g.strokeStyle] = [p.contrast ? 2 : 1.5, p.contrast ? '#000000' : lighter(tint, 0.5)];
  g.stroke();
};

export const art: TableArt<ShogiScene> = {
  surface: { material: 'felt', tint: '#17463a' },

  board(g, s, p) {
    const { x, y, size, cell } = s.board;
    const narrow = s.width === 420;
    const rim = narrow ? 2 : 28;
    for (const stand of [s.stands.you, s.stands.rival]) wood(g, p, STAND, stand, narrow ? 8 : 10, narrow ? 3 : 8);
    wood(g, p, BOARD, { x: x - rim, y: y - rim, w: size + rim * 2, h: size + rim * 2 }, narrow ? 2 : 5, narrow ? 5 : 14);
    const ink = p.contrast ? '#000000' : '#33210f';
    [g.strokeStyle, g.fillStyle] = [ink, ink];
    g.beginPath();
    for (let k = 1; k < 9; k++) {
      g.moveTo(x + k * cell, y);
      g.lineTo(x + k * cell, y + size);
      g.moveTo(x, y + k * cell);
      g.lineTo(x + size, y + k * cell);
    }
    g.lineWidth = narrow ? 1 : 1.4;
    g.stroke();
    g.lineWidth = narrow ? 2 : 2.6;
    g.strokeRect(x, y, size, size);
    // Four dots mark off the three ranks where pieces are promoted.
    for (const dx of [3, 6])
      for (const dy of [3, 6]) {
        g.beginPath();
        g.arc(x + dx * cell, y + dy * cell, narrow ? 3 : 4.4, 0, Math.PI * 2);
        g.fill();
      }
    if (!narrow) return;
    // On a phone the edge is too thin for them, so files and ranks are printed in the squares.
    g.font = '600 9px system-ui, sans-serif';
    [g.textBaseline, g.textAlign] = ['top', 'left'];
    for (let k = 0; k < 9; k++) {
      g.textAlign = 'left';
      g.fillText(String(s.turned ? k + 1 : 9 - k), x + k * cell + 3, y + 3);
      g.textAlign = 'right';
      g.fillText('abcdefghi'[s.turned ? 8 - k : k], x + size - 3, y + k * cell + 3);
    }
  },
  boardKey: (s) => `${s.width}:${s.turned}`,

  piece(g, t, p) {
    if (t.kind === 'mark') return squareMark(g, t.w, t.h, t.mark, p);
    if (t.kind === 'square' || t.kind === 'hand') return;
    if (t.kind === 'man') return shogiPiece(g, t.w, t.h, { ...t, kind: t.as, faces: shogiFaces, wood: maple }, p);
    if (t.kind === 'choice') {
      plaque(g, t.w, t.h, 12, p, '#7a4d31');
      if (t.selected) outline(g, t.w, t.h, { radius: 12, state: 'chosen' }, p);
      g.translate(t.w * 0.07, t.h * 0.05);
      shogiPiece(g, t.w * 0.86, t.h * 0.86, { ...t, kind: t.as, faces: shogiFaces, wood: maple }, p);
    } else if (t.kind === 'tag') {
      g.save();
      g.globalAlpha = t.can ? 1 : 0.6;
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
      const size = t.h < 90 ? 44 : 62;
      g.translate((t.h < 90 ? 28 : 42) - size / 2, t.h / 2 - size / 2);
      shogiPiece(g, size, size, { ...t, kind: 'king', faces: shogiFaces, wood: maple }, p);
    }
  },

  look: (t) =>
    t.kind === 'man' || t.kind === 'choice' ? `${t.kind}:${t.as}:${t.promoted}:${t.theirs}:${t.ruler}:${t.simple}:${t.w}:${t.kind === 'choice' && t.selected}`
    : t.kind === 'mark' ? `mark:${t.mark}:${t.w}`
    : t.kind === 'seat' ? `seat:${t.theirs}:${t.ruler}:${t.simple}:${t.w}:${t.active}`
    : t.kind === 'tag' ? `tag:${t.w}:${t.can}:${t.selected}`
    : t.kind,
  height: (t) => (t.kind === 'man' ? 1.3 : t.kind === 'choice' ? 3 : t.kind === 'tag' ? 1 : 0),
  cut: (t) => t.kind === 'man',
  edge(g, t) {
    if (t.kind === 'man') return shogiEdge(g, t.w, t.h, { kind: t.as, theirs: t.theirs });
    g.beginPath();
    g.rect(0, 0, t.w, t.h);
  },

  moments(next, prev, fx) {
    const standing = (s: ShogiScene) => new Map(s.items.flatMap((t) => (t.kind === 'man' ? [[t.id, t] as const] : [])));
    const [now, was] = [standing(next), standing(prev)];
    const to = next.items.find((t) => t.kind === 'mark' && t.mark === 'to');
    const before = prev.items.find((t) => t.kind === 'mark' && t.mark === 'to');
    if (!to || to.id === before?.id) return;
    for (const [id, t] of now) {
      const then = was.get(id);
      if (t.kind !== 'man' || then?.kind !== 'man') continue;
      // It has changed sides.
      if (then.theirs !== t.theirs) return fx.ring(to.id, { colour: '#ffe3ae', radius: next.board.cell });
      if (t.promoted && !then.promoted) return fx.burst(to.id, { colour: '#ff8a5c', count: 26, reach: next.board.cell * 1.6 });
    }
  },
};
