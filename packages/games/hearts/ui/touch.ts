// What a Hearts player may be seen touching: the cards on the trick, the other players and what they have taken. A card in the hand, and one
// laid out to pass, has no name here, so it is never shared.
import type { Frame } from '@boardgamecommons/core';
import { cardTouch, type TouchTable } from '@boardgamecommons/presentation';
import type { HeartsScene } from './model.ts';

export const touch = (scene: HeartsScene, f: Frame): TouchTable => cardTouch(scene, f, (i) => (i.kind !== 'card' || i.id.startsWith('trick:') ? i.id : undefined));
