// What a Euchre player may be seen touching: the trick, the other players, the tricks taken, what was called and the scores. A card in the hand has
// no name here, so it is never shared. Neither is the card turned up, the pile it lies on or a tile: pointing at them would tell a partner what to call.
import type { Frame } from '@boardgamecommons/core';
import { cardTouch, type TouchTable } from '@boardgamecommons/presentation';
import type { EuchreScene } from './model.ts';

export const touch = (scene: EuchreScene, f: Frame): TouchTable => {
  const calling = scene.items.some((i) => i.id === 'turned');
  return cardTouch(scene, f, (i) => ((i.kind === 'card' && !i.id.startsWith('trick:')) || (calling && i.kind === 'kitty') ? undefined : i.id));
};
