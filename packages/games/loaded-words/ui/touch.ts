// What a player may be seen touching: the players, the teams and the weighings already made. The nine words are never shared: a weigher's
// finger would give the word away.
import type { Frame } from '@boardgamecommons/core';
import { sceneTouch, type TouchTable } from '@boardgamecommons/presentation';
import type { Thing, WordsScene } from './model.ts';

export function touch(scene: WordsScene, f: Frame): TouchTable {
  const at = (seat: string) => scene.items.find((i) => i.id === `seat:${seat}`)!;
  return sceneTouch<Thing>(scene, {
    seats: Object.fromEntries(f.seats.map((s) => [s, { x: at(s).x + at(s).w / 2, y: at(s).y + at(s).h / 2 }])),
    // There is no bare table to touch: wherever one player's is, another's holds their tray or the words they choose from.
    top: { x: scene.width / 2, y: 2, rx: 1, ry: 1 },
    fixed: true,
    name: (i) => (i.kind === 'seat' || i.kind === 'team' ? i.id : i.kind === 'scale' && i.lean && !i.live ? i.id : undefined),
  });
}
