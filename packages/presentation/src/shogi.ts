// Shogi pieces: flat wedges of pale wood that point at the other player, which is the only sign of whose they are. The characters come from
// `@boardgamecommons/presentation/faces/shogi`. The simple signs are a letter with an arrow for every way the piece goes. A device without a
// Japanese font shows both.
import { veneer, type G, type Paint } from './paint.ts';
import { darker } from './pieces.ts';

export type ShogiKind = 'pawn' | 'lance' | 'knight' | 'silver' | 'gold' | 'bishop' | 'rook' | 'king';
/** What a piece says: `ruler` is the other king, whose character has one stroke fewer. */
export type ShogiFace = ShogiKind | 'ruler' | 'tokin' | 'promoted lance' | 'promoted knight' | 'promoted silver' | 'horse' | 'dragon';

const TURNED: Partial<Record<ShogiKind, ShogiFace>> = { pawn: 'tokin', lance: 'promoted lance', knight: 'promoted knight', silver: 'promoted silver', bishop: 'horse', rook: 'dragon' };
/** How big each kind is beside the king, as real sets have them. */
const SIZE: Record<ShogiKind, number> = { king: 1, rook: 0.97, bishop: 0.97, gold: 0.94, silver: 0.94, knight: 0.9, lance: 0.87, pawn: 0.83 };
export const SHOGI_LETTERS: Record<ShogiKind, string> = { pawn: 'P', lance: 'L', knight: 'N', silver: 'S', gold: 'G', bishop: 'B', rook: 'R', king: 'K' };

/** The ways each piece goes, clockwise from straight ahead: 1 for a step, 2 for as far as it likes. */
const GOLDEN = '11101011';
const GOES: Record<ShogiFace, string> = {
  pawn: '10000000', lance: '20000000', knight: '00000000', silver: '11010101', gold: GOLDEN, bishop: '02020202', rook: '20202020', king: '11111111', ruler: '11111111',
  tokin: GOLDEN, 'promoted lance': GOLDEN, 'promoted knight': GOLDEN, 'promoted silver': GOLDEN, horse: '12121212', dragon: '21212121',
};

/** The outline, in a box of 100, for a piece that points up. */
const OUTLINE: [number, number][] = [[50, 5], [78, 19], [87, 93], [13, 93], [22, 19]];
const trace = (g: G, points: [number, number][], dy = 0) => {
  g.beginPath();
  for (const [x, y] of points) g.lineTo(x, y + dy);
  g.closePath();
};

export interface ShogiLook {
  kind: ShogiKind;
  promoted?: boolean;
  /** Points down, at the player looking: the other player's. */
  theirs?: boolean;
  /** The second player's king, by custom the stronger one's. */
  ruler?: boolean;
  /** Letters and arrows instead of characters. */
  simple?: boolean;
  /** The outlines from `@boardgamecommons/presentation/faces/shogi`. Without them it shows the simple signs. */
  faces?: Record<ShogiFace, string>;
  /** A pale wood, such as maple. */
  wood?: string;
}

/** Traces the edge of a piece in its square box, for an outline or a light round it. */
export function shogiEdge(g: G, w: number, h: number, o: Pick<ShogiLook, 'kind' | 'theirs'>): void {
  g.beginPath();
  for (const [x, y] of OUTLINE) g.lineTo(...place(x, y, w, h, o));
  g.closePath();
}
const place = (x: number, y: number, w: number, h: number, o: Pick<ShogiLook, 'kind' | 'theirs'>): [number, number] => {
  const k = SIZE[o.kind] * (o.theirs ? -1 : 1);
  return [w * (0.5 + ((x - 50) / 100) * k), h * (0.5 + ((y - 50) / 100) * k)];
};

const BOX = '#ecc988';

/** Paints a piece in a square box. */
export function shogiPiece(g: G, w: number, h: number, o: ShogiLook, p: Paint): void {
  const size = SIZE[o.kind];
  const points = OUTLINE.map(([x, y]): [number, number] => {
    const k = o.theirs ? -size : size;
    return [50 + (x - 50) * k, 50 + (y - 50) * k];
  });
  // Promoted pieces are turned over, and their other side is written in red. High Contrast swaps black and white instead.
  const dark = p.contrast && o.promoted;
  const ink = p.contrast ? (dark ? '#ffffff' : '#000000') : o.promoted ? '#b01d14' : '#1d1410';
  g.save();
  g.scale(w / 100, h / 100);
  g.lineJoin = 'round';
  if (p.contrast) {
    trace(g, points);
    [g.fillStyle, g.lineWidth, g.strokeStyle] = [dark ? '#000000' : '#ffffff', 4, dark ? '#ffffff' : '#000000'];
    g.fill();
    g.stroke();
  } else {
    // The near edge, then the face.
    trace(g, points, 5);
    g.fillStyle = darker(BOX, 0.48);
    g.fill();
    trace(g, points, 2.5);
    g.fillStyle = darker(BOX, 0.26);
    g.fill();
    trace(g, points);
    g.fillStyle = BOX;
    g.fill();
    g.save();
    g.clip();
    if (o.wood) {
      g.globalAlpha = 0.55;
      g.fillStyle = veneer(g, p, o.wood, { material: 'oak', tint: BOX, size: 260 });
      g.fillRect(0, 0, 100, 100);
      g.globalAlpha = 1;
    }
    const lit = g.createLinearGradient(20, 5, 75, 98);
    lit.addColorStop(0, 'rgba(255, 246, 214, 0.5)');
    lit.addColorStop(0.55, 'rgba(255, 226, 160, 0.12)');
    lit.addColorStop(1, 'rgba(120, 70, 20, 0.2)');
    g.fillStyle = lit;
    g.fillRect(0, 0, 100, 100);
    g.restore();
    // Each bevel is as light as the way it faces.
    const middle = points.reduce(([a, b], [x, y]) => [a + x / 5, b + y / 5], [0, 0]);
    points.forEach(([x, y], i) => {
      const [nx, ny] = points[(i + 1) % 5];
      const [mx, my] = [(x + nx) / 2 - middle[0], (y + ny) / 2 - middle[1]];
      const light = -(mx * 0.5 + my * 0.86) / Math.hypot(mx, my);
      const inset = (a: number, b: number): [number, number] => [a + (middle[0] - a) * 0.025, b + (middle[1] - b) * 0.025];
      g.beginPath();
      g.moveTo(...inset(x, y));
      g.lineTo(...inset(nx, ny));
      [g.lineWidth, g.strokeStyle] = [2, light > 0 ? `rgba(255, 250, 228, ${0.35 + light * 0.55})` : `rgba(98, 54, 14, ${0.16 - light * 0.3})`];
      g.stroke();
    });
    trace(g, points);
    [g.lineWidth, g.strokeStyle] = [0.8, 'rgba(74, 40, 12, 0.65)'];
    g.stroke();
  }
  // From here on, the way the piece points is up.
  g.translate(50, 50);
  if (o.theirs) g.rotate(Math.PI);
  g.scale(size, size);
  const face = o.promoted ? TURNED[o.kind]! : o.kind === 'king' && o.ruler ? 'ruler' : o.kind;
  if (o.simple || !o.faces) signs(g, face, SHOGI_LETTERS[o.kind], o.promoted ?? false, o.theirs ? Math.PI : 0, ink);
  else {
    g.translate(0, 6);
    g.scale(0.29, 0.31);
    const cut = new Path2D(o.faces[face]);
    if (!p.contrast) {
      // Cut into the wood: the far lip catches the light.
      g.save();
      const down = o.theirs ? -1 : 1;
      g.translate(3 * down, 4.5 * down);
      [g.fillStyle, g.strokeStyle, g.lineWidth] = ['rgba(255, 248, 222, 0.8)', 'rgba(255, 248, 222, 0.8)', 7];
      g.fill(cut);
      g.stroke(cut);
      g.restore();
    }
    // Written with a brush: a font's thin strokes would vanish on a small piece.
    [g.fillStyle, g.strokeStyle, g.lineWidth] = [ink, ink, p.contrast ? 10 : 8];
    g.fill(cut);
    g.stroke(cut);
  }
  g.restore();
}

/** The letter stays upright, and the arrows turn with the piece. */
function signs(g: G, face: ShogiFace, letter: string, plus: boolean, turn: number, ink: string): void {
  const [cx, cy] = [0, 8];
  g.save();
  g.translate(cx, cy);
  g.rotate(-turn);
  g.font = '800 38px system-ui, sans-serif';
  [g.fillStyle, g.textAlign, g.textBaseline] = [ink, 'center', 'alphabetic'];
  g.fillText(letter, plus ? 3 : 0, 13.5);
  if (plus) {
    g.font = '800 24px system-ui, sans-serif';
    g.fillText('+', -13, 1);
  }
  g.restore();
  [g.fillStyle, g.strokeStyle, g.lineWidth, g.lineCap] = [ink, ink, 4, 'round'];
  const arrow = (x: number, y: number, angle: number, long: boolean) => {
    g.save();
    g.translate(x, y);
    g.rotate(angle);
    if (long) {
      // An arrow: it goes on.
      g.beginPath();
      g.moveTo(0, 5);
      g.lineTo(0, -3);
      g.moveTo(-4.5, -1.5);
      g.lineTo(0, -7);
      g.lineTo(4.5, -1.5);
      g.stroke();
    } else {
      g.beginPath();
      g.arc(0, 0, 3.6, 0, Math.PI * 2);
      g.fill();
    }
    g.restore();
  };
  // Where each arrow has room inside the wedge.
  const AT: [number, number][] = [[0, -31], [17, -24], [26, 8], [25, 32], [0, 33], [-25, 32], [-26, 8], [-17, -24]];
  [...GOES[face]].forEach((far, d) => far !== '0' && arrow(...AT[d], (d * Math.PI) / 4, far === '2'));
  if (face !== 'knight') return;
  // A knight jumps: two ahead and one to the side.
  for (const side of [-1, 1]) {
    g.beginPath();
    g.moveTo(side * 5, -14);
    g.lineTo(side * 5, -27);
    g.lineTo(side * 15, -27);
    g.stroke();
    g.beginPath();
    g.arc(side * 17, -27, 3.6, 0, Math.PI * 2);
    g.fill();
  }
}
