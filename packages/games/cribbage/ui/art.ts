// Cribbage's look: a walnut pegboard with brass edges on russet baize, and the Kit's ivory cards with green backs.
import { cardArt, cardFeel, cardBack, outline, tile, type CardThing, type G, type Paint, type TableArt } from '@boardgamecommons/presentation';
import { ROW } from './board.ts';
import { BOARD, type CribbageScene, type Thing } from './model.ts';

const back = (g: G, w: number, h: number, p: Paint) => cardBack(g, w, h, { colour: '#2c5140' }, p);
const isCard = (t: Thing): t is CardThing => !['board', 'peg', 'deck', 'tab', 'number'].includes(t.kind);

function wood(g: G, s: CribbageScene, p: Paint): void {
  const b = s.pegs;
  const ink = p.contrast ? (p.dark ? '#ffffff' : '#000000') : '#d9b56a';
  g.save();
  if (!p.contrast) [g.shadowColor, g.shadowBlur, g.shadowOffsetY] = ['rgba(0, 0, 0, 0.45)', 14 * p.scale, 5 * p.scale];
  g.beginPath();
  g.roundRect(b.x, b.y, b.w, b.h, 9);
  g.fillStyle = p.contrast ? (p.dark ? '#000000' : '#ffffff') : p.material('walnut', BOARD);
  g.fill();
  g.restore();
  g.beginPath();
  g.roundRect(b.x + 1, b.y + 1, b.w - 2, b.h - 2, 8);
  [g.lineWidth, g.strokeStyle] = [1.5, ink];
  g.stroke();
  const r = b.step * 0.27;
  for (let side = 0; side < b.sides; side++)
    for (let n = 0; n <= b.target; n++) {
      const [x, y] = b.hole(side, n);
      const end = n === 0 || n === b.target;
      g.beginPath();
      g.arc(x, y, end ? r * 1.7 : r, 0, Math.PI * 2);
      g.fillStyle = p.contrast ? ink : 'rgba(20, 8, 0, 0.72)';
      g.fill();
      // Its own colour rings where a side starts and ends, and each tenth hole.
      if (!end && (n > ROW ? n - ROW : n) % 10) continue;
      [g.lineWidth, g.strokeStyle] = [end ? 1.6 : 1, p.contrast ? ink : s.tones[side]];
      g.stroke();
    }
}

export const art: TableArt<CribbageScene> = {
  ...cardFeel,
  surface: { material: 'felt', tint: '#5a2f27' },
  board(g, s, p) {
    cardArt.board(g, s, p);
    wood(g, s, p);
  },
  boardKey: (s) => `${s.card.w}:${s.places.map((at) => at.x).join()}:${s.pegs.sides}:${s.pegs.target}`,

  piece(g, t, p) {
    if (isCard(t)) return cardArt.piece(g, t, p, back);
    if (t.kind === 'deck') {
      for (let i = 3; i >= 0; i--) {
        g.save();
        g.translate(i * 0.8, i * 1.6);
        back(g, t.w, t.h, p);
        g.restore();
      }
      if (t.selected || t.moveIndex !== undefined) outline(g, t.w, t.h, { radius: t.w * 0.09, state: t.selected ? 'chosen' : 'legal' }, p);
    } else if (t.kind === 'peg') {
      const [c, r] = [t.w / 2, t.w / 2];
      g.beginPath();
      g.arc(c, c, r, 0, Math.PI * 2);
      const shine = g.createRadialGradient(c - r * 0.35, c - r * 0.4, r * 0.1, c, c, r);
      shine.addColorStop(0, '#ffffff');
      shine.addColorStop(0.35, t.tone);
      shine.addColorStop(1, t.tone);
      g.fillStyle = p.contrast ? t.tone : shine;
      g.globalAlpha = t.back && !p.contrast ? 0.72 : 1;
      g.fill();
      g.globalAlpha = 1;
      [g.lineWidth, g.strokeStyle] = [p.contrast ? 2 : 1, p.contrast ? (p.dark ? '#ffffff' : '#000000') : 'rgba(20, 8, 0, 0.7)'];
      g.stroke();
    } else if (t.kind === 'number') {
      // A little smaller than the space a finger has for it, on a wide table.
      const [rim, size] = t.w > 60 ? [7, t.w - 14] : [0, t.w];
      g.translate(rim, rim);
      tile(g, size, size, { colour: '#efe3c6', radius: 9 }, p);
      if (t.selected || t.moveIndex !== undefined) outline(g, size, size, { radius: 9, state: t.selected ? 'chosen' : 'legal' }, p);
    } else if (t.kind === 'tab') {
      const ink = p.contrast ? (p.dark ? '#ffffff' : '#000000') : '#d9b56a';
      g.beginPath();
      g.roundRect(0, 0, t.w, t.h, 9);
      g.fillStyle = p.contrast ? (p.dark ? '#000000' : '#ffffff') : `rgba(0, 0, 0, ${t.selected ? 0.5 : 0.24})`;
      g.fill();
      [g.lineWidth, g.strokeStyle, g.globalAlpha] = [t.selected ? 2.5 : 1, ink, t.selected || p.contrast ? 1 : 0.5];
      g.stroke();
      g.globalAlpha = 1;
    }
  },
  look(t) {
    if (isCard(t)) return cardArt.look(t);
    if (t.kind === 'peg') return `peg:${t.w}:${t.tone}:${t.back}`;
    return `${t.kind}:${t.w}:${Boolean(t.selected)}:${t.moveIndex !== undefined}`;
  },
  height: (t) => (isCard(t) ? cardArt.height(t) : t.kind === 'peg' || t.kind === 'deck' ? 2 : 0),
  cut: (t) => t.kind === 'peg',

  moments(next, prev, fx) {
    for (const [side, { score, at }] of Object.entries(next.shown)) {
      const more = score - (prev.shown[side]?.score ?? score);
      if (more > 0) fx.rise(at, `+${more}`, { colour: '#fff1c4', size: next.card.w * 0.4 });
    }
  },
};
