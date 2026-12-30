// Spades' look: the Kit's ivory cards on midnight blue baize, with a brass or a steel plate for each pair and bone tiles to bid with.
import { cardArt, cardFeel, cardBack, outline, tile, type G, type Paint, type TableArt } from '@boardgamecommons/presentation';
import { TEAMS } from '../src/score.ts';
import { signed, type Pair, type SpadesScene } from './model.ts';

const back = (g: G, w: number, h: number, p: Paint) => cardBack(g, w, h, { colour: '#23375f' }, p);

export const art: TableArt<SpadesScene> = {
  ...cardFeel,
  surface: { material: 'felt', tint: '#1d3154' },
  board: cardArt.board,
  boardKey: (s) => `${s.card.w}:${s.places.length}`,

  piece(g, t, p) {
    if (t.kind !== 'bid') return cardArt.piece(g, t, p, back);
    tile(g, t.w, t.h, { colour: '#efe3c6', radius: 10 }, p);
    if (t.selected || t.moveIndex !== undefined) outline(g, t.w, t.h, { radius: 10, state: t.selected ? 'chosen' : 'legal' }, p);
  },
  look(t) {
    return t.kind === 'bid' ? `bid:${t.w}:${Boolean(t.selected)}:${t.moveIndex !== undefined}` : cardArt.look(t);
  },
  height: (t) => (t.kind === 'bid' ? 2 : cardArt.height(t)),

  moments(next, prev, fx) {
    if (next.taken && !prev.taken) fx.ring(`trick:${next.taken}`, { radius: next.card.h * 0.8 });
    if (next.scored && next.scored.hand !== prev.scored?.hand)
      for (const [pair, points] of Object.entries(next.scored.points)) fx.rise(`pair:${TEAMS.indexOf(pair as Pair)}`, signed(points), { colour: points < 0 ? '#ffb3b3' : '#fff6dd', size: next.card.w * 0.4 });
  },
};
