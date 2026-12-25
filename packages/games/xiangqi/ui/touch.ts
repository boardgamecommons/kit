// What a Chinese Chess player may be seen touching: men on the board or taken, and the players. An empty point is never shared, on either player's turn,
// because a finger on one shows where its owner is thinking of moving. Nor is anything they could pick up or play just now.
import type { Frame } from '@boardgamecommons/core';
import { sceneTouch, type TouchTable } from '@boardgamecommons/presentation';
import type { View } from '../src/index.ts';
import type { XiangqiScene, Thing } from './model.ts';

export function touch(scene: XiangqiScene, f: Frame): TouchTable {
  const { seats } = f.view as unknown as View;
  const plates = scene.items.filter((i) => i.kind === 'seat');
  return sceneTouch<Thing>(scene, {
    seats: Object.fromEntries(plates.map((p) => [seats[p.side === 'red' ? 0 : 1], { x: p.x + p.w / 2, y: p.y + p.h / 2 }])),
    top: { x: scene.width / 2, y: scene.height / 2, rx: scene.width * 0.71, ry: scene.height * 0.71 },
    // Marks belong to one player's own thinking, and the sheet is only on some screens.
    printed: (i) => i.kind === 'mark' || i.kind === 'sheet',
    name: (i) => {
      if (i.kind === 'seat') return i.id;
      if (i.kind === 'man') return i.selected ? undefined : i.id;
      if (i.kind !== 'point') return undefined;
      const [x, y] = [i.x + i.w / 2, i.y + i.h / 2];
      const man = scene.items.find((m) => m.kind === 'man' && !m.selected && Math.abs(m.x + m.w / 2 - x) < 1 && Math.abs(m.y + m.h / 2 - y) < 1);
      return man?.id;
    },
  });
}
