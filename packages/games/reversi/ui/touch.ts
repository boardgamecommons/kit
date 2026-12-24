// What a Reversi player may be seen touching: discs already down and the players. An empty square is never shared, on either player's
// turn, because a finger on one shows where its owner is thinking of playing. Nor is your heap of discs, which only you see.
import type { Frame } from '@boardgamecommons/core';
import { sceneTouch, type TouchTable } from '@boardgamecommons/presentation';
import type { State } from '../src/index.ts';
import type { ReversiScene, Thing } from './model.ts';

export function touch(scene: ReversiScene, f: Frame): TouchTable {
  const { seats } = f.view as unknown as State;
  const plates = scene.items.filter((i) => i.kind === 'seat');
  return sceneTouch<Thing>(scene, {
    seats: Object.fromEntries(plates.map((p) => [seats[p.owner - 1], { x: p.x + p.w / 2, y: p.y + p.h / 2 }])),
    // Both players see the board the same way up, and the table shows in its corners.
    fixed: true,
    top: { x: scene.width / 2, y: scene.height / 2, rx: scene.width * 0.71, ry: scene.height * 0.71 },
    printed: () => false,
    name: (i) => (i.kind === 'seat' ? i.id : i.kind === 'square' ? (i.disc ? i.id.replace('square', 'disc') : undefined) : i.id.startsWith('disc:') && !i.selected ? i.id : undefined),
  });
}
