// What a Draughts player may be seen touching: men on the board, those taken, and the players. An empty square is never shared, because a
// finger on one shows where its owner is thinking of going, and neither is a man its owner could move now.
import type { Frame } from '@boardgamecommons/core';
import { sceneTouch, type TouchTable } from '@boardgamecommons/presentation';
import type { DraughtsScene, Thing } from './model.ts';

export function touch(scene: DraughtsScene, _f: Frame): TouchTable {
  const plates = scene.items.filter((i) => i.kind === 'seat');
  return sceneTouch<Thing>(scene, {
    seats: Object.fromEntries(plates.map((p) => [p.id.replace('seat:', ''), { x: p.x + p.w / 2, y: p.y + p.h / 2 }])),
    // Each player sees the board from their own side, so a place on the bare table turns with it.
    top: { x: scene.width / 2, y: scene.height / 2, rx: scene.width * 0.71, ry: scene.height * 0.71 },
    printed: (i) => i.kind === 'mark',
    name: (i) => (i.kind === 'seat' ? i.id : i.kind === 'square' ? (i.man ? i.id : undefined) : i.kind === 'man' ? (i.gone ? i.id : 'man') : undefined),
  });
}
