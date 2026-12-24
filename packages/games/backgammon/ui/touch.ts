// What a Backgammon player may be seen touching: checkers on the board, the dice, the cube, the trays and the players. A point is shared only
// while it holds checkers on everybody's table, and never while its owner could move from it or to it, because that would show what they are thinking of.
import type { Frame } from '@boardgamecommons/core';
import { sceneTouch, type TouchTable } from '@boardgamecommons/presentation';
import { BAR, OFF } from '../src/board.ts';
import type { State } from '../src/index.ts';
import type { BackgammonScene, Thing } from './model.ts';

export function touch(scene: BackgammonScene, f: Frame): TouchTable {
  const { seats, men } = f.view as unknown as State;
  const me = f.seat === seats[1] ? 1 : 0;
  const middle = scene.width / 2;
  const points = scene.items.filter((i) => i.kind === 'point');
  const over = (i: Thing) => points.find((p) => i.x + i.w / 2 > p.x && i.x + i.w / 2 < p.x + p.w && i.y + i.h / 2 > p.y && i.y + i.h / 2 < p.y + p.h);
  /** A checker moved but not confirmed is still where it was to everybody else. */
  const known = (id?: string) => {
    const [kind, at] = (id ?? '').split(':');
    const n = Number(at);
    const some = kind === 'point' ? men[0][n].length + men[1][25 - n].length : kind === 'bar' ? men[n][BAR].length : kind === 'tray' ? men[n][OFF].length : 0;
    return some ? id : undefined;
  };
  return sceneTouch<Thing>(scene, {
    // They sit across from each other, each with their own home nearest.
    seats: { [seats[me]]: { x: middle, y: scene.height }, [seats[1 - me]]: { x: middle, y: 0 } },
    top: { x: middle, y: scene.height / 2, rx: scene.width * 0.71, ry: scene.height * 0.71 },
    name(i) {
      if (i.kind === 'point') return i.men ? known(i.id) : undefined;
      if (i.kind === 'man') return known(over(i)?.id);
      if (i.kind === 'slab') return known(`tray:${i.owner}`);
      return i.kind === 'die' ? `dice:${i.owner}` : i.kind === 'tag' || i.kind === 'felt' ? undefined : i.id;
    },
  });
}
