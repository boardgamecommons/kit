// Gin rummy's look: the Kit's ivory cards with their burgundy backs on deep teal baize, brass plates to knock on, and a band of gold or teal along each meld in
// your hand.
import { cardArt, cardFeel, cardBack, outline, tile, type TableArt } from '@boardgamecommons/presentation';
import type { GinScene, Thing } from './model.ts';

type Lying = Exclude<Thing, { kind: 'stock' | 'plate' | 'meld' }>;
const isCard = (t: Thing): t is Lying => !['stock', 'plate', 'meld'].includes(t.kind);
/** The band of one meld, and of the next. */
const BANDS = ['#a67108', '#2f8f8a'];

export const art: TableArt<GinScene> = {
  ...cardFeel,
  surface: { material: 'felt', tint: '#123f47' },
  board: cardArt.board,
  boardKey: (s) => `${s.card.w}:${s.places.map((at) => at.x).join()}`,

  piece(g, t, p) {
    if (isCard(t)) {
      if (t.id === 'drawn') return cardBack(g, t.w, t.h, {}, p);
      cardArt.piece(g, t, p);
      if (!('join' in t) || !t.join) return;
      // One band along the top edge of a meld, from its first card to its last.
      const [from, to] = [t.join === 'left' ? t.w * 0.14 : 0, t.join === 'right' ? t.w * 0.92 : t.w];
      g.beginPath();
      g.rect(from, t.h * 0.012, to - from, t.h * 0.034);
      g.fillStyle = p.contrast ? ['#000000', '#8a8a8a'][t.tone!] : BANDS[t.tone!];
      g.fill();
    } else if (t.kind === 'stock') {
      const layers = Math.min(5, Math.ceil(t.count / 8));
      for (let i = layers; i >= 0; i--) {
        g.save();
        g.translate(i * 0.8, i * 1.6);
        cardBack(g, t.w, t.h, {}, p);
        g.restore();
      }
      if (t.selected || t.moveIndex !== undefined) outline(g, t.w, t.h, { radius: t.w * 0.09, state: t.selected ? 'chosen' : 'legal' }, p);
    } else if (t.kind === 'plate') {
      const h = t.h - 6;
      const tool = t.id === 'sort' || t.id === 'reorder';
      const lit = t.moveIndex !== undefined || tool;
      tile(g, t.w, h, { colour: p.contrast ? (lit ? '#ffffff' : '#b4b4b4') : tool ? '#efe3c6' : lit ? '#d9b56a' : '#8f8a6d', radius: 10, side: 4 }, p);
      if (p.contrast) {
        [g.lineWidth, g.strokeStyle] = [2, '#000000'];
        g.beginPath();
        g.roundRect(0, 0, t.w, h, 10);
        g.stroke();
      }
      if (t.selected || t.moveIndex !== undefined) outline(g, t.w, h, { radius: 10, state: t.selected ? 'chosen' : 'legal' }, p);
    } else if (t.moveIndex !== undefined) outline(g, t.w, t.h, { radius: 8, state: t.selected ? 'chosen' : 'legal' }, p);
  },
  look(t) {
    if (isCard(t)) return `${t.id === 'drawn' ? 'back:' : ''}${cardArt.look(t)}:${'join' in t ? `${t.join}${t.tone}` : ''}`;
    return `${t.kind}:${t.id === 'sort' || t.id === 'reorder'}:${t.w}:${t.h}:${t.kind === 'stock' ? Math.ceil(t.count / 8) : ''}:${Boolean(t.selected)}:${t.moveIndex !== undefined}`;
  },
  height: (t) => (isCard(t) ? cardArt.height(t) : t.kind === 'meld' ? 0 : 2),

  moments(next, prev, fx) {
    for (const [seat, score] of Object.entries(next.scores)) {
      const more = score - (prev.scores[seat] ?? score);
      if (more > 0) fx.rise(`seat:${seat}`, `+${more}`, { colour: '#fff1c4', size: next.width < next.height ? 34 : 50 });
    }
  },
};
