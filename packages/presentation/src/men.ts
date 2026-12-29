// Men that stand on a board of squares, and the marks on the squares under them. The pictures come from `@boardgamecommons/presentation/men/chess`
// and `/men/draughts`, which a game imports and passes in, so a table without them downloads none. Until a picture arrives, and in High
// Contrast, each man is a drawn shape that nobody can take for another.
import type { G, Paint } from './paint.ts';
import { HC_MARK, type Item } from './scene.ts';

export type Shade = 'white' | 'black';
export type Chessman = 'king' | 'queen' | 'rook' | 'bishop' | 'knight' | 'pawn';
export type Pictures<K extends string> = Record<Shade, Record<K, string>>;

/** A chessman is painted this much larger than its square, which its foot stands in: a king's crown shows over the square behind. */
const TALL = 1.5;

type Box = Pick<Item, 'x' | 'y' | 'w' | 'h'>;
/** Where a chessman's item goes, for the square it stands on. Give the square `rest: square`, so a man dropped there keeps its size. */
export const standing = ({ x, y, w, h }: Box): Box => ({ x: x - (w * (TALL - 1)) / 2, y: y - (h * (TALL - 1)) / 2, w: w * TALL, h: h * TALL });

// Outlines in a box of 150, one square being 100 in the middle of it. Each is the right half, from the foot up, as [from the middle, down].
const HALF: Record<Exclude<Chessman, 'knight'>, [number, number][]> = {
  pawn: [[29, 118], [29, 109], [19, 100], [9, 82], [15, 78], [15, 72], [9, 70], [14, 62], [14, 54], [8, 46], [0, 44]],
  rook: [[32, 118], [32, 108], [22, 99], [18, 68], [26, 60], [26, 40], [15, 40], [15, 48], [7, 48], [7, 40]],
  bishop: [[31, 118], [31, 108], [21, 99], [11, 68], [19, 63], [19, 57], [11, 55], [16, 45], [12, 34], [3, 24], [6, 18], [3, 12], [0, 11]],
  queen: [[34, 118], [34, 107], [24, 98], [13, 62], [21, 57], [21, 51], [15, 49], [28, 20], [16, 30], [13, 14], [6, 28], [0, 10]],
  king: [[34, 118], [34, 107], [24, 98], [14, 62], [22, 57], [22, 51], [15, 49], [24, 25], [5, 21], [5, 16], [12, 16], [12, 9], [5, 9], [5, 2], [0, 2]],
};
const KNIGHT = 'M43 118V108Q52 102 55 94Q58 78 70 69L60 70Q50 78 44 74Q38 68 42 60L58 40Q62 30 71 26L73 13L83 26Q104 34 107 70Q108 90 98 99L107 108V118Z';

const profile = (kind: Chessman): Path2D => {
  if (kind === 'knight') return new Path2D(KNIGHT);
  const [path, half] = [new Path2D(), HALF[kind]];
  for (const [x, y] of half) path.lineTo(75 + x, y);
  for (const [x, y] of [...half].reverse()) path.lineTo(75 - x, y);
  path.closePath();
  return path;
};

const INK: Record<Shade, { fill: string; line: string }> = { white: { fill: '#f4ead6', line: '#2a1c10' }, black: { fill: '#2b2420', line: '#f0dfc0' } };
const flat = (shade: Shade, p: Paint) => (p.contrast ? { fill: shade === 'white' ? '#ffffff' : '#000000', line: shade === 'white' ? '#000000' : '#ffffff' } : INK[shade]);

/** A chessman, in the box `standing` gave its item. */
export function chessman(g: G, w: number, h: number, o: { kind: Chessman; shade: Shade; pictures?: Pictures<Chessman> }, p: Paint): void {
  const picture = p.contrast || !o.pictures ? null : p.image(o.pictures[o.shade][o.kind]);
  if (picture) return void g.drawImage(picture, 0, 0, w, h);
  const { fill, line } = flat(o.shade, p);
  g.save();
  g.scale(w / 150, h / 150);
  g.lineJoin = g.lineCap = 'round';
  const shape = profile(o.kind);
  // The far line keeps a man apart from a square of its own colour.
  [g.lineWidth, g.strokeStyle] = [13, fill];
  g.stroke(shape);
  [g.lineWidth, g.strokeStyle] = [7, line];
  g.stroke(shape);
  g.fillStyle = fill;
  g.fill(shape);
  g.beginPath();
  if (o.kind === 'knight') g.arc(66, 45, 1.5, 0, Math.PI * 2);
  else if (o.kind === 'bishop') g.moveTo(78, 46), g.lineTo(85, 33);
  else if (o.kind !== 'pawn') g.moveTo(75 - 22, 99), g.lineTo(75 + 22, 99);
  [g.lineWidth, g.strokeStyle] = [4, line];
  g.stroke();
  g.restore();
}

/** A draughtsman, in a box the size of its square. A crowned one is two high and wears a crown. */
export function draughtsman(g: G, w: number, h: number, o: { crowned?: boolean; shade: Shade; pictures?: Pictures<'man' | 'crowned'> }, p: Paint): void {
  const picture = p.contrast || !o.pictures ? null : p.image(o.pictures[o.shade][o.crowned ? 'crowned' : 'man']);
  const { fill, line } = flat(o.shade, p);
  g.save();
  g.scale(w / 100, h / 100);
  g.lineJoin = 'round';
  if (picture) g.drawImage(picture, 0, 0, 100, 100);
  else {
    const disc = (y: number, r: number) => {
      g.beginPath();
      g.ellipse(50, y, r, r * 0.8, 0, 0, Math.PI * 2);
    };
    for (const y of o.crowned ? [60, 52, 45, 37] : [58, 49]) {
      disc(y, 40);
      [g.fillStyle, g.lineWidth, g.strokeStyle] = [fill, 3.5, line];
      g.fill();
      g.stroke();
    }
    if (!o.crowned) disc(49, 26), g.stroke();
  }
  if (o.crowned) {
    const y = picture ? 32 : 37;
    g.beginPath();
    for (const [dx, dy] of [[-17, 11], [-20, -9], [-9, 0], [0, -14], [9, 0], [20, -9], [17, 11]]) g.lineTo(50 + dx, y + dy);
    g.closePath();
    [g.lineWidth, g.strokeStyle, g.fillStyle] = [picture ? 5 : 4, picture ? '#2a1c10' : line, picture ? '#e0ac3e' : line];
    g.stroke();
    g.fill();
  }
  g.restore();
}

/** What a square says about the man on it, or the one that may come: the last move's two ends, the man in hand, where it may go, what it
 * would take there, and a king in check. */
export type SquareMark = 'from' | 'to' | 'held' | 'go' | 'take' | 'check';

/** Marks a square, painted from (0, 0). Each mark has a shape of its own and never leans on colour. `round` is for a board whose men stand on
 * crossings, where there is no square to mark. */
export function squareMark(g: G, w: number, h: number, mark: SquareMark, p: Paint, round = false): void {
  const u = w / 100;
  /** The edge of the place, so far in. */
  const edge = (inset: number) => {
    g.beginPath();
    if (round) g.arc(w / 2, h / 2, w / 2 - inset * u, 0, Math.PI * 2);
    else g.rect(inset * u, inset * u, w - inset * 2 * u, h - inset * 2 * u);
  };
  const line = (width: number, colour: string) => {
    if (p.contrast) {
      [g.lineWidth, g.strokeStyle] = [(width + 6) * u, HC_MARK.halo];
      g.stroke();
    }
    [g.lineWidth, g.strokeStyle] = [width * u, colour];
    g.stroke();
  };
  /** The four corners of the square, each `long`. */
  const corners = (inset: number, long: number) => {
    g.beginPath();
    for (const [sx, sy] of [[1, 1], [-1, 1], [-1, -1], [1, -1]]) {
      const at = (dx: number, dy: number): [number, number] => [w / 2 + sx * (dx * u - w / 2), h / 2 + sy * (dy * u - h / 2)];
      g.moveTo(...at(inset, inset + long));
      g.lineTo(...at(inset, inset));
      g.lineTo(...at(inset + long, inset));
    }
  };
  g.save();
  g.lineCap = g.lineJoin = 'round';
  if (mark === 'go') {
    g.beginPath();
    g.arc(w / 2, h / 2, 13 * u, 0, Math.PI * 2);
    if (p.contrast) line(5, HC_MARK.legal);
    g.fillStyle = p.contrast ? HC_MARK.legal : 'rgba(255, 246, 214, 0.92)';
    g.fill();
    if (!p.contrast) {
      line(3, '#163b2c');
      g.beginPath();
      g.arc(w / 2, h / 2, 21 * u, 0, Math.PI * 2);
      line(7, '#163b2c');
      line(3.5, '#74edb7');
    }
  } else if (mark === 'take') {
    if (!p.contrast) corners(7, 22), line(12, 'rgba(48, 28, 10, 0.75)');
    corners(7, 22);
    line(7, p.contrast ? HC_MARK.legal : '#fff3c9');
  } else if (mark === 'held') {
    edge(4);
    g.fillStyle = p.contrast ? 'transparent' : 'rgba(255, 207, 92, 0.45)';
    g.fill();
    line(6, p.contrast ? HC_MARK.chosen : '#ffcf5c');
  } else if (mark === 'check') {
    if (!p.contrast) {
      const glow = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w * 0.7);
      glow.addColorStop(0, 'rgba(214, 40, 40, 0.95)');
      glow.addColorStop(1, 'rgba(214, 40, 40, 0.25)');
      g.fillStyle = glow;
      edge(0);
      g.fill();
    }
    for (const inset of round ? [2, 8] : [5, 15]) {
      edge(inset);
      line(4, p.contrast ? HC_MARK.chosen : '#ffd9d0');
    }
  } else {
    if (!p.contrast) {
      g.fillStyle = mark === 'to' ? 'rgba(120, 190, 140, 0.5)' : 'rgba(120, 190, 140, 0.3)';
      edge(0);
      g.fill();
    }
    // Where it came from is dashed: the square is empty now.
    if (mark === 'from') g.setLineDash([9 * u, 11 * u]);
    edge(4);
    line(4, p.contrast ? HC_MARK.legal : '#d5f0dc');
  }
  g.restore();
}
