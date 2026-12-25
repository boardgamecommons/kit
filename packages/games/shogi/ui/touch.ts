// What a Shogi player may be seen touching: pieces on the board or in either hand, and the players. An empty square is never shared, on either
// player's turn, because a finger on one shows where its owner is thinking of moving. Nor is anything they could pick up or play just now.
import type { Frame } from '@boardgamecommons/core';
import { sceneTouch, type TouchTable } from '@boardgamecommons/presentation';
import type { View } from '../src/index.ts';
import type { ShogiScene, Thing } from './model.ts';

export function touch(scene: ShogiScene, f: Frame): TouchTable {
  const { seats } = f.view as unknown as View;
  const plates = scene.items.filter((i) => i.kind === 'seat');
  return sceneTouch<Thing>(scene, {
    seats: Object.fromEntries(plates.map((p) => [seats[p.ruler ? 1 : 0], { x: p.x + p.w / 2, y: p.y + p.h / 2 }])),
    top: { x: scene.width / 2, y: scene.height / 2, rx: scene.width * 0.71, ry: scene.height * 0.71 },
    // Marks belong to one player's own thinking.
    printed: (i) => i.kind === 'mark',
    name: (i) => {
      if (i.kind === 'seat') return i.id;
      if (i.kind === 'man') return i.selected ? undefined : i.id;
      if (i.kind !== 'square') return undefined;
      const [x, y] = [i.x + i.w / 2, i.y + i.h / 2];
      const man = scene.items.find((m) => m.kind === 'man' && !m.selected && Math.abs(m.x + m.w / 2 - x) < 1 && Math.abs(m.y + m.h / 2 - y) < 1);
      return man?.id;
    },
  });
}
