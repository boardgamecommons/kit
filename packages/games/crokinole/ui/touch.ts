// What a Crokinole player may be seen touching: discs already played, the hole and the players. On your own turn the whole board is left out,
// because a finger on it is taking aim.
import type { Frame } from '@boardgamecommons/core';
import { sceneTouch, type TouchTable } from '@boardgamecommons/presentation';
import type { State } from '../src/index.ts';
import type { CrokinoleScene, Thing } from './model.ts';

export function touch(scene: CrokinoleScene, f: Frame): TouchTable {
  const { seats } = f.view as unknown as State;
  const table = sceneTouch<Thing>(scene, {
    seats: Object.fromEntries(scene.items.filter((i) => i.kind === 'seat').map((i) => [seats[Number(i.id.slice(5))], { x: i.x + i.w / 2, y: i.y + i.h / 2 }])),
    top: { x: scene.board.x, y: scene.board.y, rx: scene.width * 0.71, ry: scene.height * 0.71 },
    printed: () => false,
    name: (i) => (i.kind !== 'disc' || i.lies === 'board' ? i.id : i.lies === 'ditch' || i.lies === 'aside' ? i.id : undefined),
  });
  // A finger anywhere may be the start of a pull.
  if (scene.aiming) table.boxes.push({ x: -scene.width, y: -scene.height, w: scene.width * 3, h: scene.height * 3, choice: true });
  return table;
}
