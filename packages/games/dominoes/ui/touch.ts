// What a Dominoes player may be seen touching: the other players, and in a game without partners the line and the bare table. A tile in the hand, the
// boneyard and the place a tile would go have no name here, so they are never shared. Partners may not talk, and a finger on one end of the line
// would tell a partner what to play, so in pairs the line and the table are closed.
import type { Frame } from '@boardgamecommons/core';
import { sceneTouch, type TouchTable } from '@boardgamecommons/presentation';
import type { View } from '../src/index.ts';
import type { DominoScene } from './model.ts';

export function touch(scene: DominoScene, f: Frame): TouchTable {
  const { pairs } = (f.view as unknown as View).house;
  const { x, y, w, h } = scene.cloth;
  const me = f.seat ?? f.seats[0];
  return sceneTouch(scene, {
    seats: Object.fromEntries(f.seats.map((s) => {
      const i = scene.items.find((t) => t.id === `seat:${s}`)!;
      return [s, s === me ? { x: scene.width / 2, y: scene.height } : { x: i.x + i.w / 2, y: i.y + i.h / 2 }];
    })),
    top: pairs ? { x: 0, y: 0, rx: 1, ry: 1 } : { x: x + w / 2, y: y + h / 2, rx: w / 2, ry: h / 2 },
    // By its numbers, not its place, which moves along when a tile joins the left end. A room takes a pair of numbers only with a comma.
    name: (t) => (t.kind === 'seat' ? t.id : !pairs && t.id.startsWith('line:') ? t.id.replace('-', ',') : undefined),
  });
}
