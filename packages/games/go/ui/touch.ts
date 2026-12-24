// What a Go player may be seen touching: stones already down and the players. An empty point is never shared, on either player's turn,
// because a finger on one shows where its owner is thinking of playing. Nor is your heap of stones, which only you see, or anything during
// a closer look, which shows a different part of the board on every phone.
import type { Frame } from '@boardgamecommons/core';
import { sceneTouch, type TouchTable } from '@boardgamecommons/presentation';
import type { View } from '../src/index.ts';
import type { GoScene, Thing } from './model.ts';

export function touch(scene: GoScene, f: Frame): TouchTable {
  const { seats } = f.view as unknown as View;
  const plates = scene.items.filter((i) => i.kind === 'seat');
  const whole = scene.board.shown === scene.n;
  return sceneTouch<Thing>(scene, {
    seats: Object.fromEntries(plates.map((p) => [seats[p.owner - 1], { x: p.x + p.w / 2, y: p.y + p.h / 2 }])),
    // Both players see the board the same way up, and the table shows in its corners.
    fixed: true,
    top: { x: scene.width / 2, y: scene.height / 2, rx: scene.width * 0.71, ry: scene.height * 0.71 },
    printed: () => false,
    name: (i) => {
      if (i.kind === 'seat') return i.id;
      if (!whole) return undefined;
      if (i.kind === 'point') return i.stone ? i.id.replace('point', 'stone') : undefined;
      return i.kind === 'stone' && i.id.startsWith('stone:') && !i.selected ? i.id : undefined;
    },
  });
}
