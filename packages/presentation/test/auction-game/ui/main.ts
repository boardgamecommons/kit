import { cardArt, mount, painted } from '@boardgamecommons/presentation';
import type { AuctionScene } from './model.ts';
import { model } from './model.ts';
import { touch } from './touch.ts';

mount({ model, touch, board: 'Card table', ...painted<AuctionScene>({ surface: { material: 'felt', tint: '#1c4a3a' }, board: cardArt.board, boardKey: (s) => `${s.width}:${s.places.map((p) => `${p.x},${p.y}`)}`, piece: cardArt.piece, look: cardArt.look, height: cardArt.height }) });
