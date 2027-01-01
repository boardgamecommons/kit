// Where things go on a table for two: your rival across from you, the stock and the discards between you, and a hand laid out in melds.
import { cardTable, type CardTable, type Place } from '@boardgamecommons/presentation';

type Box = { x: number; y: number; w: number; h: number };
export interface GinLayout {
  table: CardTable;
  stock: Box;
  pile: Box;
  /** Knock, pass and count, which are never there together. */
  plate: Box;
  sort: Box;
  reorder: Box;
  /** The words under the plate, and those between two hands laid out. */
  under: { x: number; y: number };
  middle: { x: number; y: number };
  deal: Box;
  open: { theirs: Spread; mine: Spread };
}
export interface Spread { x: number; y: number; w: number; card: { w: number; h: number }; step: number; gap: number }

export function layout(narrow: boolean): GinLayout {
  const table = cardTable(narrow);
  const { card } = table;
  if (narrow) {
    const open = { x: 210, w: 408, card: { w: 56, h: 80 }, step: 22, gap: 10 };
    return {
      table,
      stock: { x: 66, y: 227, ...card },
      pile: { x: 162, y: 227, ...card },
      plate: { x: 266, y: 252, w: 132, h: 64 },
      sort: { x: 354, y: 424, w: 60, h: 50 },
      reorder: { x: 290, y: 424, w: 60, h: 50 },
      under: { x: 332, y: 334 },
      middle: { x: 140, y: 372 },
      deal: { x: 312, y: 352, w: 56, h: 80 },
      open: { theirs: { ...open, y: 164 }, mine: { ...open, y: 512 } },
    };
  }
  const open = { x: 600, w: 860, card: { w: 84, h: 120 }, step: 36, gap: 26 };
  return {
    table,
    stock: { x: 420, y: 226, ...card },
    pile: { x: 554, y: 226, ...card },
    plate: { x: 712, y: 254, w: 176, h: 92 },
    sort: { x: 1052, y: 474, w: 128, h: 66 },
    reorder: { x: 912, y: 474, w: 128, h: 66 },
    under: { x: 800, y: 372 },
    middle: { x: 600, y: 382 },
    deal: { x: 1000, y: 322, ...card },
    open: { theirs: { ...open, y: 200 }, mine: { ...open, x: 640, y: 520 } },
  };
}

/** Groups of cards side by side, each a little fan. What doesn't fit in a row goes into the next. */
export function spread(sizes: readonly number[], at: Spread): { cards: Place[][]; boxes: Box[]; bottom: number } {
  const wide = (n: number) => at.card.w + (n - 1) * at.step;
  const rows: number[][] = [[]];
  let used = 0;
  sizes.forEach((n, i) => {
    if (used && used + at.gap + wide(n) > at.w) [used] = [0, rows.push([])];
    used += (used ? at.gap : 0) + wide(n);
    rows.at(-1)!.push(i);
  });
  const boxes: Box[] = [];
  rows.forEach((row, r) => {
    const total = row.reduce((sum, i) => sum + wide(sizes[i]), 0) + at.gap * (row.length - 1);
    let x = at.x - total / 2;
    for (const i of row) {
      boxes[i] = { x, y: at.y + r * (at.card.h + 4), w: wide(sizes[i]), h: at.card.h };
      x += boxes[i].w + at.gap;
    }
  });
  return { boxes, cards: sizes.map((n, i) => Array.from({ length: n }, (_, k) => ({ x: boxes[i].x + k * at.step, y: boxes[i].y, tilt: 0 }))), bottom: at.y + rows.length * (at.card.h + 4) };
}
