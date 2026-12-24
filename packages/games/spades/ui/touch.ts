// What a Spades player may be seen touching: the trick, the other players, the tricks taken and the scores. A card in the hand has no name here, so
// it is never shared, and neither is a bid. While anyone is bidding the bare cloth is closed too: it is where the bids lie.
import type { Frame } from '@boardgamecommons/core';
import { cardTouch, type TouchTable } from '@boardgamecommons/presentation';
import type { SpadesScene } from './model.ts';

export function touch(scene: SpadesScene, f: Frame): TouchTable {
  const table = cardTouch(scene, f, (i) => (i.kind === 'bid' || (i.kind === 'card' && !i.id.startsWith('trick:')) ? undefined : i.id));
  return (f.view as { phase?: string }).phase === 'bid' ? { ...table, top: { ...table.top, rx: 1, ry: 1 } } : table;
}
