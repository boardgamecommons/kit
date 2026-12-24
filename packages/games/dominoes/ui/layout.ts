// Where things go round a table of dominoes: the others along the top, the line in the middle, and your tiles in front of you with your name, the
// boneyard and a pass above them. Plain geometry, in scene units.
import { dominoRack } from '@boardgamecommons/presentation';

export interface Box { x: number; y: number; w: number; h: number }
export interface Spot {
  /** Their plate. */
  box: Box;
  /** On the plate, from its corner: their tiles, standing with their backs to you. */
  rack: Box & { middle: boolean };
  figure: { x: number; y: number; size: number };
  /** The name, with the score under it. `fit` is the room for the name. */
  words: { x: number; y: number; align: 'start' | 'middle'; fit: number };
  /** Where their tiles are laid open once a hand is over. */
  open: Box;
}
export interface Layout {
  narrow: boolean;
  width: number;
  height: number;
  /** The others, clockwise from your left. */
  others: Spot[];
  me: Omit<Spot, 'open' | 'rack'>;
  hand: Box[];
  yard: Box;
  pass: Box;
  /** Where the total of the ends is written in Fives. */
  total: { x: number; y: number };
  /** The room for the line. */
  line: Box;
  /** The least a target may be, so that a finger can hit it. */
  finger: number;
}

/** `open` is the most tiles anybody lays open, or 0 while a hand is played. */
export function layout(narrow: boolean, others: number, held: number, open: number): Layout {
  if (narrow) {
    const [width, height] = [420, 690];
    const hand = dominoRack(held, { x: 210, bottom: 684, width: 412, height: 298, most: 54, least: 48 });
    const top = Math.min(576, ...hand.map((t) => t.y));
    const strip = open ? 50 : 0;
    const alone = others === 1;
    const below = 106;
    return {
      narrow, width, height, hand, finger: 48,
      others: Array.from({ length: others }, (_, i) => {
        const w = alone ? 300 : others === 2 ? 202 : 134;
        const x = alone ? 60 : 6 + i * (w + (others === 2 ? 4 : 3));
        const box = { x, y: 8, w, h: 92 };
        return {
          box,
          rack: alone ? { x: 84, y: 50, w: 206, h: 34, middle: false } : { x: 6, y: 58, w: w - 12, h: 29, middle: true },
          figure: alone ? { x: x + 42, y: 88, size: 72 } : { x: x + 25, y: 58, size: 42 },
          words: { x: x + (alone ? 84 : 53), y: 24, align: 'start', fit: w - (alone ? 92 : 57) },
          open: { x: alone ? 8 : x, y: below, w: alone ? 404 : w, h: 46 },
        };
      }),
      me: { box: { x: 62, y: top - 68, w: 162, h: 42 }, figure: { x: 32, y: top - 25, size: 50 }, words: { x: 143, y: top - 47, align: 'middle', fit: 150 } },
      yard: { x: 304, y: top - 74, w: 110, h: 52 },
      pass: { x: 230, y: top - 74, w: 70, h: 50 },
      total: { x: 264, y: top - 47 },
      line: { x: 6, y: below + strip, w: 408, h: top - 82 - below - strip },
    };
  }
  const [width, height] = [1200, 700];
  const hand = dominoRack(held, { x: 690, bottom: 694, width: 956, height: 260, most: 92, least: 90 });
  const top = Math.min(510, ...hand.map((t) => t.y));
  const strip = open ? 82 : 0;
  return {
    narrow, width, height, hand, finger: 91,
    others: Array.from({ length: others }, (_, i) => {
      const x = others === 1 ? 414 : others === 2 ? 206 + i * 416 : 15 + i * 399;
      return {
        box: { x, y: 12, w: 372, h: 112 },
        rack: { x: 116, y: 62, w: 244, h: 40, middle: false },
        figure: { x: x + 58, y: 112, size: 98 },
        words: { x: x + 116, y: 40, align: 'start', fit: 244 },
        open: { x: others === 1 ? 170 : x, y: 132, w: others === 1 ? 860 : 372, h: 76 },
      };
    }),
    me: { box: { x: 20, y: 584, w: 168, h: 92 }, figure: { x: 104, y: 576, size: 116 }, words: { x: 104, y: 614, align: 'middle', fit: 156 } },
    yard: { x: 1012, y: top - 118, w: 172, h: 104 },
    pass: { x: 1048, y: top - 224, w: 100, h: 94 },
    total: { x: 1098, y: top - 146 },
    line: { x: 180, y: 134 + strip, w: 816, h: top - 170 - strip },
  };
}
