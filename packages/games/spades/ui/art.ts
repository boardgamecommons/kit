// Spades' look: the Kit's ivory cards on midnight blue baize, with a brass or a steel plate for each pair and bone tiles to bid with.
import { cardArt, cardBack, outline, tile, type G, type Paint, type TableArt } from '@boardgamecommons/presentation';
import { PAIR_INK, signed, type SpadesScene, type Thing } from './model.ts';

const back = (g: G, w: number, h: number, p: Paint) => cardBack(g, w, h, { colour: '#23375f' }, p);
const own = (t: Thing) => t.kind === 'bid' || t.kind === 'pair';

function plate(g: G, t: Thing & { kind: 'pair' }, p: Paint): void {
  const ink = p.contrast ? (p.dark ? '#ffffff' : '#000000') : PAIR_INK[t.pair];
  g.beginPath();
  g.roundRect(0, 0, t.w, t.h, 10);
  g.fillStyle = p.contrast ? (p.dark ? '#000000' : '#ffffff') : 'rgba(0, 0, 0, 0.34)';
  g.fill();
  [g.lineWidth, g.strokeStyle] = [p.contrast ? 2 : 1.25, ink];
  g.stroke();
  g.beginPath();
  g.roundRect(6, 7, 4, t.h - 14, 2);
  g.fillStyle = ink;
  g.fill();
  if (t.bags < 0) return;
  // Ten studs: a bag fills one, and the tenth costs a hundred.
  const [from, step, r] = [t.w > 200 ? 32 : 24, (t.w - (t.w > 200 ? 56 : 40)) / 9, t.w > 200 ? 4.5 : 3];
  for (let i = 0; i < 10; i++) {
    g.beginPath();
    g.arc(from + i * step, t.h * 0.8, r, 0, Math.PI * 2);
    g.fillStyle = ink;
    if (i < t.bags) g.fill();
    g.globalAlpha = i < t.bags || p.contrast ? 1 : 0.55;
    g.lineWidth = 1.25;
    g.stroke();
    g.globalAlpha = 1;
  }
}

export const art: TableArt<SpadesScene> = {
  surface: { material: 'felt', tint: '#1d3154' },
  board: cardArt.board,
  boardKey: (s) => `${s.card.w}:${s.places.length}`,

  piece(g, t, p) {
    if (t.kind === 'pair') return plate(g, t, p);
    if (t.kind !== 'bid') return cardArt.piece(g, t, p, back);
    tile(g, t.w, t.h, { colour: '#efe3c6', radius: 10 }, p);
    if (t.selected || t.moveIndex !== undefined) outline(g, t.w, t.h, { radius: 10, state: t.selected ? 'chosen' : 'legal' }, p);
  },
  look(t) {
    if (t.kind === 'pair') return `pair:${t.pair}:${t.w}:${t.bags}`;
    return t.kind === 'bid' ? `bid:${t.w}:${Boolean(t.selected)}:${t.moveIndex !== undefined}` : cardArt.look(t);
  },
  height: (t) => (own(t) ? (t.kind === 'bid' ? 2 : 0) : cardArt.height(t as Exclude<Thing, { kind: 'bid' | 'pair' }>)),

  moments(next, prev, fx) {
    if (next.taken && !prev.taken) fx.ring(`trick:${next.taken}`, { radius: next.card.h * 0.8 });
    if (next.scored && next.scored.hand !== prev.scored?.hand)
      for (const [pair, points] of Object.entries(next.scored.points)) fx.rise(`pair:${pair}`, signed(points), { colour: points < 0 ? '#ffb3b3' : '#fff6dd', size: next.card.w * 0.4 });
  },
};
