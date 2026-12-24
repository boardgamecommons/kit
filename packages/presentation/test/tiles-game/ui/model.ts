// The tiles fixture's Scene: your rack, the other player's from behind, the wall, what is down, a pot of chips and a line of dominoes.
import type { ToGame } from '@boardgamecommons/core';
import { chainLayout, chipRow, chipStacks, chipWords, dominoName, indexOf, MAHJONG_FACES, mahjongName, rackLayout, wallLayout, type ChipStack, type DominoEnds, type Item, type MahjongFace, type Scene } from '@boardgamecommons/presentation';
import type { Tile, View } from '../src/index.ts';

export type Thing =
  | (Item & { kind: 'tile'; shows: MahjongFace | null; stands: boolean })
  | (Item & { kind: 'domino'; ends: DominoEnds })
  | (Item & { kind: 'chips'; stack: ChipStack });
export type TilesScene = Scene<Thing>;

const face = (t: Tile) => MAHJONG_FACES[t >> 2];
/** Every tile of a double six set, end to end. */
export const LINE: DominoEnds[] = [];
{
  const left: DominoEnds[] = [];
  for (let a = 0; a <= 6; a++) for (let b = a; b <= 6; b++) left.push([a, b]);
  const walk = (at: number): boolean => {
    if (!left.length) return true;
    for (let i = 0; i < left.length; i++) {
      const [a, b] = left[i];
      if (a !== at && b !== at) continue;
      const [tile] = left.splice(i, 1);
      LINE.push(a === at ? [a, b] : [b, a]);
      if (walk(a === at ? b : a)) return true;
      LINE.pop();
      left.splice(i, 0, tile);
    }
    return false;
  };
  walk(6);
}

export function model({ frame: f, pending }: ToGame, narrow: boolean): TilesScene {
  const v = f.view as unknown as View;
  const [width, height] = narrow ? [420, 720] : [1200, 700];
  const me = Math.max(0, v.seats.indexOf(f.seat ?? ''));
  const chosen = (pending as { put: Tile } | null)?.put;
  const items: Thing[] = [];

  const wall = wallLayout(v.wall, { x: width * 0.05, y: narrow ? 92 : 104, width: width * 0.9, long: 55 });
  wall.forEach((spot, i) => items.push({ id: `wall:${i}`, kind: 'tile', ...spot, label: i ? '' : `Wall, ${v.wall} tiles`, shows: null, stands: false }));
  // The other rack is known by its places alone.
  const theirs = v.racks[1 - me];
  const count = typeof theirs === 'number' ? theirs : theirs.length;
  rackLayout(count, { x: width / 2, bottom: narrow ? 72 : 84, width: width * (narrow ? 0.9 : 0.5), least: 0, most: 50 }).forEach((spot, i) =>
    items.push({ id: `theirs:${i}`, kind: 'tile', ...spot, label: i ? '' : `The other rack, ${count} tiles`, shows: null, stands: true }));

  const box = narrow ? { x: 10, y: 210, w: 400, h: 290 } : { x: 40, y: 190, w: 700, h: 330 };
  const n = v.down.length;
  const chain = chainLayout(LINE.slice(0, n).map(([a, b]) => a === b), { first: 0, box });
  chain.places.forEach(({ flip, ...spot }, i) => items.push({ id: `domino:${i}`, kind: 'domino', ...spot, label: dominoName(LINE[i]), ends: flip ? [LINE[i][1], LINE[i][0]] : LINE[i], stuff: 'tile' }));

  v.down.slice(-6).forEach((t, i) => items.push({
    id: `tile:${t}`, kind: 'tile', x: (narrow ? 14 : 780) + i * (narrow ? 34 : 60), y: narrow ? 142 : 210, w: narrow ? 32 : 56, h: narrow ? 48 : 84, label: `${mahjongName(face(t))}, put down`, shows: face(t), stands: false, stuff: 'tile', from: 'theirs:0',
  }));
  const stacks = chipStacks(n * 5);
  chipRow(stacks, { x: narrow ? 320 : 960, bottom: narrow ? 200 : 480, width: narrow ? 160 : 340, size: narrow ? 44 : 84 }).forEach((spot, i) =>
    items.push({ id: `chips:${i}`, kind: 'chips', ...spot, label: i ? '' : `Pot, ${chipWords(stacks)}`, stack: stacks[i], stuff: 'chip' }));

  const mine = v.racks[me];
  if (typeof mine !== 'number') {
    const turn = f.seat !== null && f.activeSeats.includes(f.seat);
    rackLayout(mine.length, { x: width / 2, bottom: height - 18, width: width * (narrow ? 0.96 : 0.86), least: 48, apart: turn }).forEach((spot, i) => {
      const t = mine[i];
      items.push({
        id: `tile:${t}`, kind: 'tile', ...spot, label: `${mahjongName(face(t))}${turn && i === mine.length - 1 ? ', just drawn' : ''}`, shows: face(t), stands: true, stuff: 'tile',
        move: { put: t }, moveIndex: indexOf(f.legalMoves, { put: t }), selected: chosen === t, data: { rack: String(i) }, draggable: turn, from: 'wall:0',
      });
    });
  }
  const rest = chosen === undefined ? undefined : mahjongName(face(chosen));
  return { width, height, status: f.outcome ? 'The wall is short' : 'Put a tile down', confirmLabel: rest && `Put down ${rest}`, items };
}
