// What a Cribbage player may be seen touching: whatever lies face up for everyone, the other players, the crib and the pegboard. A card in the hand, one
// chosen for the crib, a claim and an answer have no name here, so they are never shared. The bare cloth is open only during play: at other
// times choices lie on it.
import type { Frame } from '@boardgamecommons/core';
import { cardTouch, type TouchTable } from '@boardgamecommons/presentation';
import type { CribbageScene } from './model.ts';

const OPEN = ['seat', 'taken', 'board'];

export function touch(scene: CribbageScene, f: Frame): TouchTable {
  const table = cardTouch(scene, f, (i) => (OPEN.includes(i.kind) || i.id === 'starter' || i.id.startsWith('pile:') ? i.id : undefined));
  return (f.view as { phase?: string }).phase === 'play' ? table : { ...table, top: { ...table.top, rx: 1, ry: 1 } };
}
