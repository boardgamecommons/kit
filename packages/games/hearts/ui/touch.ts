// What a Hearts player may be seen touching: the cards on the trick, the other players and what they have taken. A card in the hand, and one
// laid out to pass, has no name here, so it is never shared.
import type { Frame } from '@boardgamecommons/core';
import { sceneTouch, type TouchTable } from '@boardgamecommons/presentation';
import type { HeartsScene, Thing } from './model.ts';

export function touch(scene: HeartsScene, f: Frame): TouchTable {
  const narrow = scene.width < scene.height;
  const at = (seat: string) => {
    const i = scene.items.find((t) => t.id === `seat:${seat}`)!;
    return seat === (f.seat ?? f.seats[0]) ? { x: scene.width / 2, y: scene.height } : { x: i.x + i.w / 2, y: i.y + i.h / 2 };
  };
  return sceneTouch<Thing>(scene, {
    seats: Object.fromEntries(f.seats.map((s) => [s, at(s)])),
    // The cloth above the hand.
    top: narrow ? { x: 210, y: 284, rx: 205, ry: 205 } : { x: 600, y: 305, rx: 540, ry: 205 },
    name: (i) => (i.kind !== 'card' || i.id.startsWith('trick:') ? i.id : undefined),
  });
}
