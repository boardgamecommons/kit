// What a 500 player may be seen touching: the trick, the other players, the tricks taken, the bid and the scores. A card in the hand or on its way
// to being laid away has no name here, so it is never shared. Neither is a tile: pointing at one would tell a partner what to bid.
import type { Frame } from '@boardgamecommons/core';
import { cardTouch, type TouchTable } from '@boardgamecommons/presentation';
import type { FiveHundredScene } from './model.ts';

export const touch = (scene: FiveHundredScene, f: Frame): TouchTable => cardTouch(scene, f, (i) => (i.kind === 'card' && !i.id.startsWith('trick:') ? undefined : i.id));
