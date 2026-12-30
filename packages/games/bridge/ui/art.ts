// Bridge's look: the Kit's ivory cards on moss baize, a bone tile for each bid, brass for the one that stands, and a brass dealer's button.
import { cardArt, cardBack, cardFeel, outline, tile, type G, type Paint, type TableArt } from '@boardgamecommons/presentation';
import type { BridgeScene } from './model.ts';

const back = (g: G, w: number, h: number, p: Paint) => cardBack(g, w, h, { colour: '#6b2737' }, p);

function rim(g: G, w: number, h: number, colour: string, wide: number): void {
  g.beginPath();
  g.roundRect(wide / 2, wide / 2, w - wide, h - wide, w * 0.085);
  [g.lineWidth, g.strokeStyle] = [wide, colour];
  g.stroke();
}

/** Under a pile of tricks: a wide soft shadow and a tight dark one, so that it stands on the cloth. */
function grounded(g: G, w: number, h: number, high: number, p: Paint): void {
  g.save();
  for (const [blur, drop, alpha] of [[7, 3, 0.4], [2, 1, 0.5]]) {
    [g.shadowColor, g.shadowBlur, g.shadowOffsetX, g.shadowOffsetY] = [`rgba(0, 0, 0, ${alpha})`, blur * p.scale, drop * 0.5 * p.scale, (drop + high) * p.scale];
    g.beginPath();
    g.roundRect(1, 1, w - 2, h - 2, w * 0.09);
    g.fillStyle = '#000000';
    g.fill();
  }
  g.restore();
}

export const art: TableArt<BridgeScene> = {
  ...cardFeel,
  surface: { material: 'felt', tint: '#2c4a2f' },
  board: cardArt.board,
  boardKey: (s) => `${s.card.w}:${s.places.map((p) => `${p.x},${p.y}`)}`,

  piece(g, t, p) {
    if (t.kind === 'taken' && t.tricks && !p.contrast) grounded(g, t.w, t.h, Math.min(2, t.tricks * 0.3), p);
    if (t.kind !== 'dealer') {
      cardArt.piece(g, t, p, back);
      // A thin gold rim on every card you may play now, which the shaded ones beside it have not.
      if (t.kind === 'card' && t.moveIndex !== undefined && !t.selected && !p.contrast && t.side !== 'back') rim(g, t.w, t.h, 'rgba(232, 184, 84, 0.85)', 1.5);
      return;
    }
    tile(g, t.w, t.h, { colour: p.contrast ? '#ffffff' : '#d9b56a', radius: t.w / 2, side: 3 }, p);
    if (!p.contrast) return;
    g.beginPath();
    g.arc(t.w / 2, t.h / 2, t.w / 2 - 1, 0, Math.PI * 2);
    [g.lineWidth, g.strokeStyle] = [2, '#000000'];
    g.stroke();
  },
  /** Under the pointer or the keyboard, before anything is chosen. */
  pointed(g, t, p) {
    if (t.kind === 'card' || t.kind === 'call') outline(g, t.w, t.h, { radius: t.kind === 'card' ? t.w * 0.09 : Math.min(10, t.h * 0.18), state: 'legal', colour: '#ffdc8a' }, p);
  },
  look: (t) => (t.kind === 'dealer' ? `dealer:${t.w}` : cardArt.look(t)),
  height: (t) => (t.kind === 'dealer' ? 1 : cardArt.height(t)),

  moments(next, prev, fx) {
    if (next.taken && !prev.taken) fx.ring(`trick:${next.taken}`, { radius: next.card.h * 0.8 });
    if (next.scored && next.scored.hand !== prev.scored?.hand) fx.rise(next.scored.at, `+${next.scored.points}`, { colour: '#fff6dd', size: next.card.w * 0.4 });
  },
};
