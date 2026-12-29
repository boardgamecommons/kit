// Hearts' look: ivory cards on bottle-green baize, gold thread sewn into the cloth, burgundy engraved backs. Painted once here; the Kit draws it
// on the GPU stage and on Compatibility, moves the cards and casts their shadows.
import { cardArt, cardFeel, type TableArt } from '@boardgamecommons/presentation';
import type { HeartsScene } from './model.ts';

export const art: TableArt<HeartsScene> = {
  ...cardFeel,
  surface: { material: 'felt', tint: '#14503f' },

  board: cardArt.board,
  boardKey: (s) => `${s.card.w}:${s.places.length}`,
  piece: (g, t, p) => cardArt.piece(g, t, p),
  look: cardArt.look,
  height: cardArt.height,

  moments(next, prev, fx) {
    if (!next.taken || prev.taken) return;
    const { by, points, queen } = next.taken;
    if (points) fx.rise(by, `+${points}`, { colour: queen ? '#ffb3b3' : '#fff6dd', size: next.card.w * 0.42 });
    if (queen) fx.burst(by, { colour: '#ff6b6b', count: 34, reach: next.card.h });
    else if (points) fx.burst(by, { colour: '#ff9c9c', count: 10 + points * 3, reach: next.card.h * 0.7 });
    fx.ring(by, { radius: next.card.h * 0.8 });
  },
};
