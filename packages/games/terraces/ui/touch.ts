// What a Terraces player may be seen touching: laid tiles, the bag, the players and the table round the garden. The rack is private, and an
// empty square is never shared, because a finger on one shows where its owner is thinking of building.
import type { Frame } from '@boardgamecommons/core';
import { sceneTouch, type TouchTable } from '@boardgamecommons/presentation';
import type { GardenScene, Thing } from './model.ts';

export function touch(scene: GardenScene, f: Frame): TouchTable {
  const at = (seat: string) => {
    const i = scene.items.find((t) => t.id === `seat:${seat}`)!;
    return { x: i.x + i.w / 2, y: i.y + i.h / 2 };
  };
  return sceneTouch<Thing>(scene, {
    seats: Object.fromEntries(f.seats.map((s) => [s, at(s)])),
    // Everyone sees the garden the same way up.
    fixed: true,
    top: { x: scene.width / 2, y: scene.height / 2, rx: scene.width * 0.71, ry: scene.height * 0.71 },
    name(i) {
      if (i.kind === 'seat' || i.kind === 'bag') return i.id;
      const square = i.kind === 'cell' && i.taken && !i.selected ? i.data!.cell : i.kind === 'tile' && i.laid ? i.data!.at : undefined;
      return square && `tile:${square}`;
    },
  });
}
