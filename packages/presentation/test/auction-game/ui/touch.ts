import type { Frame } from '@boardgamecommons/core';
import { cardTouch, type TouchTable } from '@boardgamecommons/presentation';
import type { AuctionScene } from './model.ts';

export const touch = (scene: AuctionScene, f: Frame): TouchTable => cardTouch(scene, f, (i) => (/^(hand|laid):/.test(i.id) ? undefined : i.id));
