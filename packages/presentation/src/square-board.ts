// A square board for two, such as Go or Reversi: where the board, the players, your pieces and the table's own tags go, on a wide table and
// on a phone, and the closer look a finger gets at a board whose places are smaller than a fingertip.
import { useEffect, useState } from 'react';
import type { FigureSpot, Item } from './scene.ts';

/** The smallest a target may be under a finger, in CSS px, and a little over so rounding never goes under it. */
const FINGER = 44.5;

/** The part of a board being looked at closely: its first column and row, and how many of each show. */
export interface Close { x: number; y: number; shown: number }

export interface SquareBoard {
  width: number;
  height: number;
  /** The board's edge, frame not included. */
  x: number;
  y: number;
  /** How wide it is. */
  size: number;
  /** How tall it is: the same, unless it has more rows than columns. */
  tall: number;
  /** From one place to the next. */
  cell: number;
  /** The first column and row that show, counted from the top left as the player sees it. */
  from: { x: number; y: number };
  shown: number;
  centre(x: number, y: number): [number, number];
  /** A target that tiles the board without gaps or overlaps. */
  box(x: number, y: number): { x: number; y: number; w: number; h: number };
  shows(x: number, y: number): boolean;
  /** The players' plates, and where their figures stand: yours by your hand, the other across the table. */
  plates: Record<'you' | 'rival', { x: number; y: number; w: number; h: number; feet: Pick<FigureSpot, 'x' | 'y' | 'size'> }>;
  /** The piece on top of your heap, and how big it is there. */
  heap: { x: number; y: number; size: number };
  /** Where the pieces each player has taken lie: `inTray` sets them out. */
  trays: Record<'you' | 'rival', { x: number; y: number; w: number; h: number }>;
  /** Up to two tags for what is done beside the board, such as passing. */
  tags: { x: number; y: number; w: number; h: number }[];
  /** Where a small picture of the whole board goes during a closer look. */
  map: { x: number; y: number; w: number; h: number };
}

/** `on` says whether pieces lie on the crossings of lines, as in Go, or inside squares. `rim` is the room for a wooden frame, letters included.
 * `rows` is for a board that is not square, which has no closer look. `turned` seats the player at the other side: you still ask for a place by
 * the game's own column and row, and only where it lies changes. `above` leaves that much more room over the board on a phone, for a row of pieces
 * the other player holds. */
export function squareBoard(o: { n: number; rows?: number; narrow: boolean; on: 'crossings' | 'squares'; rim?: number; close?: Close | null; turned?: boolean; above?: number }): SquareBoard {
  const { n, narrow, on, close, turned } = o;
  const rows = o.rows ?? n;
  if (close && rows !== n) throw new Error('only a square board has a closer look');
  const edge = on === 'squares' ? 0 : 0.1;
  const long = (rows + edge) / (n + edge);
  const rim = o.rim ?? (narrow ? 6 : 26);
  const size = narrow ? 420 - rim * 2 : (684 - rim * 2) / Math.max(1, long);
  const tall = size * long;
  const above = narrow ? (o.above ?? 0) : 0;
  const [width, height] = narrow ? [420, 690 + tall - size + above] : [1200, 700];
  const [x, y] = [(width - size) / 2, narrow ? 116 + above + rim : (height - tall) / 2];
  const from = close ?? { x: 0, y: 0 };
  const shown = close?.shown ?? n;
  // Lines stop half a stone or so inside the edge; squares fill it.
  const cell = size / (on === 'squares' ? shown : shown + 0.1);
  const pad = on === 'squares' ? cell / 2 : cell * 0.55;
  // Where it lies as this player sees it.
  const seen = (cx: number, cy: number): [number, number] => (turned ? [n - 1 - cx, rows - 1 - cy] : [cx, cy]);
  const centre = (cx: number, cy: number): [number, number] => {
    const [sx, sy] = seen(cx, cy);
    return [x + pad + (sx - from.x) * cell, y + pad + (sy - from.y) * cell];
  };
  const under = y + tall + rim;
  return {
    width, height, x, y, size, tall, cell, from, shown, centre,
    box(cx, cy) {
      const [mx, my] = centre(cx, cy);
      return { x: mx - cell / 2, y: my - cell / 2, w: cell, h: cell };
    },
    shows(cx, cy) {
      const [sx, sy] = seen(cx, cy);
      return sx >= from.x && sy >= from.y && sx < from.x + shown && sy < from.y + (close ? shown : rows);
    },
    plates: narrow
      ? { rival: { x: 222, y: 22, w: 188, h: 74, feet: { x: 180, y: 98, size: 78 } }, you: { x: 10, y: height - 82, w: 188, h: 74, feet: { x: 236, y: height - 10, size: 78 } } }
      : { rival: { x: 962, y: 170, w: 214, h: 96, feet: { x: 1112, y: 166, size: 132 } }, you: { x: 24, y: height - 126, w: 214, h: 96, feet: { x: 186, y: height - 130, size: 128 } } },
    heap: narrow ? { x: 14, y: under + 26, size: 42 } : { x: 26, y: height - 190, size: 54 },
    trays: narrow
      ? { rival: { x: 10, y: 30, w: 126, h: 60 }, you: { x: 10, y: under + 12, w: 264, h: 44 } }
      : { rival: { x: 962, y: 282, w: 214, h: 104 }, you: { x: 24, y: 312, w: 214, h: 104 } },
    tags: narrow
      ? [{ x: 286, y: height - 58, w: 124, h: 50 }, { x: 286, y: height - 116, w: 124, h: 50 }]
      : [{ x: 976, y: height - 96, w: 200, h: 60 }, { x: 976, y: height - 170, w: 200, h: 60 }],
    map: narrow ? { x: 10, y: 8, w: 104, h: 104 } : { x: 986, y: 330, w: 180, h: 180 },
  };
}

/** What a touch screen shows of the table, in CSS px. Null for a mouse, which can point at a place of any size. */
export type Reach = { w: number; h: number } | null;

const measure = (): Reach => (matchMedia('(pointer: coarse)').matches ? { w: innerWidth, h: innerHeight } : null);

/** For `useExtra`: the room a finger has, kept up to date. */
export function useReach(): Reach {
  const [reach, setReach] = useState<Reach>(measure);
  useEffect(() => {
    const coarse = matchMedia('(pointer: coarse)');
    const again = () => setReach(measure());
    window.addEventListener('resize', again);
    coarse.addEventListener('change', again);
    return () => {
      window.removeEventListener('resize', again);
      coarse.removeEventListener('change', again);
    };
  }, []);
  return reach;
}

/** The part of the board to look at closely round (x, y), kept on the board, with every place in it big enough for a finger. Null when the
 * whole board already is, or when so little would be left out that a closer look is not worth a tap. */
export function closer(o: { n: number; narrow: boolean; on: 'crossings' | 'squares'; reach: Reach; x: number; y: number; turned?: boolean }): Close | null {
  if (!o.reach) return null;
  const whole = squareBoard({ ...o, close: null });
  // The stage keeps 8 px clear above and below, and beside it too once the screen is wide.
  const aside = o.reach.w <= 600 ? 0 : 32;
  const unit = Math.min((o.reach.w - aside) / whole.width, (o.reach.h - 32) / whole.height);
  const shown = Math.max(3, Math.floor((whole.size * unit) / FINGER - (o.on === 'squares' ? 0 : 0.1)));
  if (shown >= o.n - 1) return null;
  const first = (at: number) => Math.max(0, Math.min(o.n - shown, at - (shown >> 1)));
  const seen = (at: number) => first(o.turned ? o.n - 1 - at : at);
  return { x: seen(o.x), y: seen(o.y), shown };
}

/** The key a place's `select` carries for a closer look, good for one position only: once anyone plays, the whole board is back. */
export const lookAt = (ply: number, x: number, y: number): string => `look:${ply}:${x},${y}`;
export function looking(local: string | null, ply: number): { x: number; y: number } | null {
  const m = /^look:(\d+):(\d+),(\d+)$/.exec(local ?? '');
  return m && Number(m[1]) === ply ? { x: Number(m[2]), y: Number(m[3]) } : null;
}

/** Your heap: three pieces, the top one to be picked up. Spread these over your own kind of piece. */
export const heapSpots = (b: SquareBoard): (Pick<Item, 'id' | 'x' | 'y' | 'w' | 'h'>)[] =>
  [['heap:0', 0.94, 0.1], ['heap:1', 0.46, -0.5], ['supply', 0, 0.06]].map(([id, dx, dy]) => ({ id: id as string, x: b.heap.x + (dx as number) * b.heap.size, y: b.heap.y + (dy as number) * b.heap.size, w: b.heap.size, h: b.heap.size }));

/** Sets out `count` taken pieces of one `size` in a tray, in the order they were taken. They overlap, and take a second row, only when they
 * have to. Spread each over its piece. */
export function inTray(tray: { x: number; y: number; w: number; h: number }, count: number, size: number): Pick<Item, 'x' | 'y' | 'w' | 'h'>[] {
  const step = (rows: number) => Math.min(size, (tray.w - size) / Math.max(1, Math.ceil(count / rows) - 1));
  const rows = step(1) >= size * 0.4 || tray.h < size * 1.5 ? 1 : 2;
  const each = Math.ceil(count / rows);
  const down = rows === 1 ? 0 : tray.h - size;
  return Array.from({ length: count }, (_, i) => ({ x: tray.x + (i % each) * step(rows), y: tray.y + (rows === 1 ? (tray.h - size) / 2 : Math.floor(i / each) * down), w: size, h: size }));
}
