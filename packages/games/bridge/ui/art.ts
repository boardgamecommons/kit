// Bridge's look: the Kit's ivory cards on moss baize, a bone tile for each bid, brass for the one that stands, and a brass dealer's button.
import { cardArt, cardBack, tile, type G, type Paint, type TableArt } from '@boardgamecommons/presentation';
import type { BridgeScene } from './model.ts';

const back = (g: G, w: number, h: number, p: Paint) => cardBack(g, w, h, { colour: '#6b2737' }, p);

export const art: TableArt<BridgeScene> = {
  surface: { material: 'felt', tint: '#2c4a2f' },
  board: cardArt.board,
  boardKey: (s) => `${s.card.w}:${s.places.map((p) => `${p.x},${p.y}`)}`,

  piece(g, t, p) {
    if (t.kind !== 'dealer') return cardArt.piece(g, t, p, back);
    tile(g, t.w, t.h, { colour: p.contrast ? '#ffffff' : '#d9b56a', radius: t.w / 2, side: 3 }, p);
    if (!p.contrast) return;
    g.beginPath();
    g.arc(t.w / 2, t.h / 2, t.w / 2 - 1, 0, Math.PI * 2);
    [g.lineWidth, g.strokeStyle] = [2, '#000000'];
    g.stroke();
  },
  look: (t) => (t.kind === 'dealer' ? `dealer:${t.w}` : cardArt.look(t)),
  height: (t) => (t.kind === 'dealer' ? 1 : cardArt.height(t)),

  moments(next, prev, fx) {
    if (next.taken && !prev.taken) fx.ring(`trick:${next.taken}`, { radius: next.card.h * 0.8 });
    if (next.scored && next.scored.hand !== prev.scored?.hand) fx.rise(next.scored.at, `+${next.scored.points}`, { colour: '#fff6dd', size: next.card.w * 0.4 });
  },
};
