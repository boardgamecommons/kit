// What a Bridge player may be seen touching: the trick, dummy, the other players, the tricks taken, the contract and the scores. A card in the hand has
// no name here, so it is never shared. Neither is a tile: pointing at one would tell a partner what to bid. While players bid, or look over a hand, nothing is.
import type { Frame } from '@boardgamecommons/core';
import { cardTouch, type TouchTable } from '@boardgamecommons/presentation';
import type { View } from '../src/index.ts';
import type { BridgeScene } from './model.ts';

export function touch(scene: BridgeScene, f: Frame): TouchTable {
  // Beside an open dummy a phone has no room for the score plates, so a finger on one could not be shown there.
  const { shown } = f.view as unknown as View;
  return cardTouch(scene, f, (i) => ((i.kind === 'card' && !i.id.startsWith('trick:')) || (i.kind === 'pair' && shown) || i.select !== undefined ? undefined : i.id));
}
