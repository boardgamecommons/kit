// What a Gin rummy player may be seen touching: the other player, the stock and the top discard. A card in the hand has no name here, so it is never shared.
// One laid out at the end lies face up, and a finger on it is a finger on its player. The bare cloth is closed while there is a card to discard or lay off,
// because the choice lies on it.
import type { Frame } from '@boardgamecommons/core';
import { cardTouch, type TouchTable } from '@boardgamecommons/presentation';
import type { View } from '../src/index.ts';
import type { GinScene } from './model.ts';

export function touch(scene: GinScene, f: Frame): TouchTable {
  const v = f.view as unknown as View;
  // While a player chooses a discard, the pile is where it would go.
  const top = v.phase === 'discard' ? undefined : `pile:${v.pile.at(-1)}`;
  const table = cardTouch(scene, f, (i) => (i.kind === 'seat' && !i.unseen ? i.id : i.id === 'stock' ? 'stock' : i.id === top ? 'pile' : undefined));
  return v.phase === 'draw' ? table : { ...table, top: { ...table.top, rx: 1, ry: 1 } };
}
