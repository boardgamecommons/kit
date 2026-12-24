// Where a backgammon table lies. A wide table has the usual board: your home at the bottom right, and points as columns. A phone held upright
// gets the same board turned a quarter: your points run down the right side to your home at the bottom, so each is a row wide enough for a finger.
import { BAR, OFF } from '../src/board.ts';

export interface Box { x: number; y: number; w: number; h: number }
/** Whose, from where the player sits. */
export type Who = 'you' | 'rival';

export interface Layout {
  narrow: boolean;
  width: number;
  height: number;
  /** The felt, the bar and trays included, and how wide the frame round it is. */
  board: Box;
  rim: number;
  /** The two halves of the board that hold points, the bar between them and the trays at the home end. */
  halves: Box[];
  bar: Box;
  tray: Box;
  /** Across a point, and how far its printed shape reaches. */
  across: number;
  reach: number;
  /** A checker. */
  man: number;
  /** The target for a point, 24 to 1 by your count; the bar and the tray have your own half. */
  box(point: number, who?: Who): Box;
  /** Where checker `k` of `n` lies on a place, by its owner's own count. */
  slot(who: Who, at: number, k: number, n: number): Box;
  /** Die `k` of `n`. */
  die(who: Who, k: number, n: number): Box;
  cube(who: Who | null): Box;
  plate: Record<Who, Box>;
  feet: Record<Who, { x: number; y: number; size: number }>;
  tags: Box[];
  /** Where the number of a point is written on the frame. */
  number(point: number): { x: number; y: number };
}

export function layout(narrow: boolean): Layout {
  const [width, height] = narrow ? [420, 690] : [1200, 640];
  const rim = narrow ? 6 : 20;
  // `across` is a point's width, `deep` the board from your side to theirs.
  const [across, deep, bar, tray, gap] = narrow ? [43, 400, 44, 36, 4] : [66, 584, 72, 68, 12];
  const [man, die, thick] = narrow ? [38, 36, 11] : [58, 56, 15];
  const long = across * 12 + bar + gap + tray;
  const board: Box = narrow ? { x: 10, y: height - rim - 2 - long, w: deep, h: long } : { x: width - rim - 6 - long, y: 28, w: long, h: deep };
  /** A box given from the home end along the board, and from your edge towards theirs. */
  const turn = (along: number, off: number, a: number, d: number): Box =>
    narrow ? { x: board.x + deep - off - d, y: board.y + long - along - a, w: d, h: a } : { x: board.x + long - along - a, y: board.y + deep - off - d, w: a, h: d };
  const home = tray + gap;
  const middle = home + across * 6;
  const along = (point: number) => {
    const i = point <= 12 ? point - 1 : 24 - point;
    return home + i * across + (i >= 6 ? bar : 0);
  };
  const side = (who: Who, off: number, d: number) => (who === 'you' ? off : deep - off - d);
  const target = deep * 0.48;
  /** The room a stack has before its checkers lie on each other. */
  const stack = deep * 0.44;
  return {
    narrow, width, height, board, rim, across, man,
    reach: deep * 0.4,
    halves: [turn(home, 0, across * 6, deep), turn(middle + bar, 0, across * 6, deep)],
    bar: turn(middle, 0, bar, deep),
    tray: turn(0, 0, tray, deep),
    box(point, who = 'you') {
      if (point === BAR) return turn(middle, side(who, 0, deep / 2), bar, deep / 2);
      if (point === OFF) return turn(0, side(who, 0, deep / 2 - 4), tray, deep / 2 - 4);
      return turn(along(point), point <= 12 ? 0 : deep - target, across, target);
    },
    slot(who, at, k, n) {
      if (at === OFF) return turn(5, side(who, 6 + k * (thick + 1.5), thick), tray - 10, thick);
      if (at === BAR) {
        // From the middle outwards, clear of the cube.
        const step = Math.min(man * 0.9, (deep / 2 - man * 2.7) / Math.max(1, n - 1));
        return turn(middle + (bar - man) / 2, side(who, deep / 2 - man * 1.7 - k * step, man), man, man);
      }
      const point = who === 'you' ? at : 25 - at;
      const step = Math.min(man * 0.9, (stack - man) / Math.max(1, n - 1));
      return turn(along(point) + (across - man) / 2, side(point <= 12 ? 'you' : 'rival', 2 + k * step, man), man, man);
    },
    die(who, k, n) {
      // Yours on your home side, theirs on the other, in the lane between the stacks.
      const start = (who === 'you' ? home : middle + bar) + across * 3;
      return turn(start - ((n - 1) / 2 - (n - 1 - k)) * (die * 1.22) - die / 2, (deep - die) / 2, die, die);
    },
    cube(who) {
      const size = narrow ? 36 : 52;
      const off = who === null ? (deep - size) / 2 : side(who, narrow ? 4 : 8, size);
      return turn(middle + (bar - size) / 2, off, size, size);
    },
    plate: narrow
      ? { rival: { x: 6, y: 4, w: 202, h: 62 }, you: { x: 212, y: 4, w: 202, h: 62 } }
      : { rival: { x: 8, y: 14, w: 186, h: 118 }, you: { x: 8, y: height - 132, w: 186, h: 118 } },
    feet: narrow
      ? { rival: { x: 176, y: 62, size: 52 }, you: { x: 382, y: 62, size: 52 } }
      : { rival: { x: 100, y: 268, size: 118 }, you: { x: 100, y: height - 140, size: 118 } },
    tags: narrow
      ? [turn(middle - 1, 4, bar + 2, 118), turn(middle - 1, deep - 122, bar + 2, 118)]
      : [turn(home + across * 3 + 6, (deep - 60) / 2, 150, 60), turn(home + across * 3 - 156, (deep - 60) / 2, 150, 60)],
    number(point) {
      const b = turn(along(point), point <= 12 ? -rim : deep, across, rim);
      return { x: b.x + b.w / 2, y: b.y + b.h / 2 };
    },
  };
}
