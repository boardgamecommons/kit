// What a player may be seen touching: the other players, and nothing else. A finger on a mill would say which gate a hidden card opens.
import type { Frame } from '@boardgamecommons/core';
import { sceneTouch, type TouchTable } from '@boardgamecommons/presentation';
import type { MillScene, Thing } from './model.ts';

export function touch(scene: MillScene, f: Frame): TouchTable {
  return sceneTouch<Thing>(scene, {
    seats: Object.fromEntries(f.seats.map((s) => {
      const i = scene.items.find((t) => t.id === `seat:${s}`)!;
      return [s, { x: i.x + i.w / 2, y: i.y + i.h / 2 }];
    })),
    top: { x: scene.width / 2, y: 2, rx: 1, ry: 1 },
    fixed: true,
    name: (i) => (i.kind === 'seat' && !i.wind ? i.id : undefined),
  });
}
