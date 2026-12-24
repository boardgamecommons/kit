// The tiles fixture's table.
import { chips, contour, domino, mahjongTile, mount, painted, recorded, type TableArt } from '@boardgamecommons/presentation';
import { mahjongFaces } from '@boardgamecommons/presentation/faces/mahjong';
import { model, type TilesScene } from './model.ts';

const art: TableArt<TilesScene> = {
  surface: { material: 'felt', tint: '#17463a' },
  height: (i) => (i.kind === 'chips' ? 1.5 : 1),
  cut: (i) => i.kind === 'chips',
  piece(g, i, p) {
    if (i.kind === 'chips') return chips(g, i.w, i.h, i.stack, p);
    if (i.kind === 'domino') return domino(g, i.w, i.h, i.ends, p);
    if (i.selected) {
      g.beginPath();
      g.roundRect(0, 0, i.w, i.h, i.w * 0.1);
      contour(g, 'chosen', p);
    }
    mahjongTile(g, i.w, i.h, { face: i.shows, stands: i.stands, corner: true, picture: mahjongFaces }, p);
  },
};

recorded('tile', () => import('@boardgamecommons/presentation/recorded/tiles'));
mount({ model, ...painted(art), board: 'Table of tiles' });
