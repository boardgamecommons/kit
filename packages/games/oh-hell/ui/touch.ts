// What an Oh Hell player may be seen touching: the trick, the other players, their bids and tricks, and the card turned up. A card in the hand
// has no name here, and neither has a bid you could still make. While anyone is bidding the bare cloth is closed too: it is where the bids lie.
import type { Frame } from '@boardgamecommons/core';
import { cardTouch, type TouchTable } from '@boardgamecommons/presentation';
import type { OhHellScene } from './model.ts';

export function touch(scene: OhHellScene, f: Frame): TouchTable {
  const table = cardTouch(scene, f, (i) => (/^(bid|hand):|^stock$/.test(i.id) ? undefined : i.id));
  return (f.view as { phase?: string }).phase === 'bid' ? { ...table, top: { ...table.top, rx: 1, ry: 1 } } : table;
}
