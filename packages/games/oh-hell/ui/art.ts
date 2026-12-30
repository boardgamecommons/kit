// Oh Hell's look: the Kit's ivory cards with teal backs on plum baize, bone tiles to bid with, and a tile by each player that turns to brass
// while they have exactly what they bid.
import { cardArt, cardFeel, cardBack, outline, tile, type G, type Paint, type TableArt } from '@boardgamecommons/presentation';
import type { OhHellScene, Thing } from './model.ts';

const back = (g: G, w: number, h: number, p: Paint) => cardBack(g, w, h, { colour: '#1c5557' }, p);
const TILE = { open: '#efe3c6', exact: '#d9b56a', missed: '#a9a493' };

export const art: TableArt<OhHellScene> = {
  ...cardFeel,
  surface: { material: 'felt', tint: '#43213f' },
  board: cardArt.board,
  boardKey: (s) => `${s.card.w}:${s.places.length}`,

  piece(g, t, p) {
    if (t.kind !== 'said' && t.kind !== 'bid') return cardArt.piece(g, t, p, back);
    const state = t.kind === 'said' ? t.state : t.barred ? 'missed' : 'open';
    const radius = Math.min(10, t.h * 0.2);
    g.save();
    // Drawn just inside its target, so tiles that touch still look apart.
    g.translate(1.5, 1.5);
    const [w, h] = [t.w - 3, t.h - 6];
    tile(g, w, h, { colour: p.contrast ? (state === 'missed' ? '#b4b4b4' : '#ffffff') : TILE[state], radius, side: 3 }, p);
    if (p.contrast) {
      // Every tile has an edge, and one that is exactly right a heavy one.
      [g.lineWidth, g.strokeStyle] = [state !== 'exact' ? 2 : t.w < 50 ? 4 : 6, '#000000'];
      g.beginPath();
      g.roundRect(0, 0, w, h, radius);
      g.stroke();
    }
    if (t.kind === 'bid' && (t.selected || t.moveIndex !== undefined)) outline(g, w, h, { radius, state: t.selected ? 'chosen' : 'legal' }, p);
    g.restore();
  },
  look(t) {
    if (t.kind === 'said') return `said:${t.w}:${t.state}`;
    return t.kind === 'bid' ? `bid:${t.w}:${t.barred}:${Boolean(t.selected)}:${t.moveIndex !== undefined}` : cardArt.look(t);
  },
  height: (t: Thing) => (t.kind === 'bid' ? 2 : t.kind === 'said' ? 1 : cardArt.height(t)),

  moments(next, prev, fx) {
    if (next.taken && !prev.taken) fx.ring(`trick:${next.taken}`, { radius: next.card.h * 0.8 });
    if (next.scored && !prev.scored)
      for (const [seat, points] of Object.entries(next.scored)) if (points) fx.rise(`said:${seat}`, `${points < 0 ? '−' : '+'}${Math.abs(points)}`, { colour: points < 0 ? '#ffb3b3' : '#fff6dd', size: next.width > next.height ? 44 : 28 });
  },
};
