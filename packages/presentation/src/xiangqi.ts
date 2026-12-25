// Chinese Chess pieces: thick wooden discs, cut with a character and one ring for Red, two for Black, so that nobody has to tell the colours
// apart. The characters come from `@boardgamecommons/presentation/faces/xiangqi`. The simple signs are a picture with a letter under it, on
// pale wood for Red and dark for Black.
import { veneer, type G, type Paint } from './paint.ts';
import { darker, lighter } from './pieces.ts';

export type XiangqiKind = 'general' | 'advisor' | 'elephant' | 'horse' | 'chariot' | 'cannon' | 'soldier';
/** As moves are written: a chariot is R, for rook, because the cannon has C. */
export const XIANGQI_LETTERS: Record<XiangqiKind, string> = { general: 'G', advisor: 'A', elephant: 'E', horse: 'H', chariot: 'R', cannon: 'C', soldier: 'S' };

export interface XiangqiLook {
  kind: XiangqiKind;
  side: 'red' | 'black';
  /** Pictures and letters instead of characters. */
  simple?: boolean;
  /** The outlines from `@boardgamecommons/presentation/faces/xiangqi`. Without them it shows the simple signs. */
  faces?: Record<'red' | 'black', Record<XiangqiKind, string>>;
  /** A pale wood, such as maple. */
  wood?: string;
}

/** The disc's own radius in a box of 100, which leaves room for its near edge. */
const R = 45;
const [CX, CY] = [50, 47];

/** Traces the edge of a piece in its square box, for an outline or a light round it. */
export function xiangqiEdge(g: G, w: number, h: number): void {
  g.beginPath();
  g.ellipse((w * CX) / 100, (h * CY) / 100, (w * R) / 100, (h * R) / 100, 0, 0, Math.PI * 2);
}

// Pictures in a box of 100, filled. A second path is cut out of the first.
const PICTURES: Record<XiangqiKind, { solid: string; cut?: string }> = {
  general: { solid: 'M14 84V72H86V84ZM14 66L8 26L30 44L50 12L70 44L92 26L86 66Z' },
  advisor: { solid: 'M50 8C62 17 74 20 88 20V48C88 70 72 84 50 94C28 84 12 70 12 48V20C26 20 38 17 50 8Z', cut: 'M45 28H55V46H70V56H55V76H45V56H30V46H45Z' },
  elephant: {
    solid: 'M8 90V50C8 32 20 22 38 22H52C56 14 66 12 74 16C88 20 94 32 94 46V74C94 82 90 86 84 86C78 86 76 82 76 78H83C85 78 86 76 86 73V58C82 62 76 64 70 62V90H54V70H28V90Z',
    cut: 'M74 36A4 4 0 1 0 82 36A4 4 0 1 0 74 36ZM54 24H58V40C58 48 64 50 68 48V53C60 56 54 50 54 42Z',
  },
  horse: { solid: 'M24 94V82Q36 74 40 64Q43 44 58 32L46 33Q34 44 27 39Q19 31 24 21L44 -4Q49 -16 60 -21L62 -36L74 -21Q99 -11 103 33Q104 58 92 70L103 82V94Z', cut: 'M50 2A4 4 0 1 0 58 2A4 4 0 1 0 50 2Z' },
  chariot: { solid: 'M50 6A44 44 0 1 0 50 94A44 44 0 1 0 50 6Z', cut: 'M45 18V38L30 24A33 33 0 0 1 45 18ZM55 18A33 33 0 0 1 70 24L55 38ZM76 30A33 33 0 0 1 82 45H62ZM82 55A33 33 0 0 1 76 70L62 55ZM70 76A33 33 0 0 1 55 82V62ZM45 82A33 33 0 0 1 30 76L45 62ZM24 70A33 33 0 0 1 18 55H38ZM18 45A33 33 0 0 1 24 30L38 45Z' },
  cannon: { solid: 'M4 46L70 14L80 10L92 32L82 38L58 50A22 22 0 1 1 22 60L14 64Q4 58 4 46Z', cut: 'M32 68A8 8 0 1 0 48 68A8 8 0 1 0 32 68Z' },
  soldier: { solid: 'M20 92V82Q36 72 40 50H32V40H38A18 18 0 1 1 62 40H68V50H60Q64 72 80 82V92Z' },
};

const INK = { red: '#a8140f', black: '#17110d' };
const BOX = '#e6bf83';
const DARK = '#3a2a22';

/** Paints a piece in a square box, always the right way up for whoever is looking. */
export function xiangqiPiece(g: G, w: number, h: number, o: XiangqiLook, p: Paint): void {
  const simple = o.simple || !o.faces;
  const black = o.side === 'black';
  const dark = black && (simple || p.contrast);
  const body = p.contrast ? (dark ? '#000000' : '#ffffff') : dark ? DARK : BOX;
  const ink = p.contrast ? (dark ? '#ffffff' : '#000000') : dark ? '#f4e3c4' : INK[o.side];
  const disc = (r: number, dy = 0) => {
    g.beginPath();
    g.arc(CX, CY + dy, r, 0, Math.PI * 2);
  };
  g.save();
  g.scale(w / 100, h / 100);
  g.lineJoin = 'round';
  if (p.contrast) {
    disc(R);
    g.fillStyle = body;
    g.fill();
    // A pale line outside keeps a black piece apart from anything dark, and a dark one a white piece from the board.
    [g.lineWidth, g.strokeStyle] = [3.5, dark ? '#ffffff' : '#000000'];
    g.stroke();
  } else {
    // The near side of a thick disc, then its top.
    disc(R, 7);
    g.fillStyle = darker(body, 0.5);
    g.fill();
    disc(R, 3.5);
    g.fillStyle = darker(body, 0.3);
    g.fill();
    disc(R);
    g.fillStyle = body;
    g.fill();
    g.save();
    g.clip();
    if (o.wood) {
      g.globalAlpha = dark ? 0.16 : 0.5;
      g.fillStyle = veneer(g, p, o.wood, { material: 'oak', tint: body, size: 240 });
      g.fillRect(0, 0, 100, 100);
      g.globalAlpha = 1;
    }
    const lit = g.createLinearGradient(20, 4, 78, 94);
    lit.addColorStop(0, dark ? 'rgba(255, 236, 205, 0.22)' : 'rgba(255, 248, 224, 0.55)');
    lit.addColorStop(0.55, 'rgba(255, 226, 170, 0.06)');
    lit.addColorStop(1, 'rgba(70, 34, 8, 0.24)');
    g.fillStyle = lit;
    g.fillRect(0, 0, 100, 100);
    g.restore();
    disc(R - 1.2);
    [g.lineWidth, g.strokeStyle] = [1.8, dark ? 'rgba(255, 232, 196, 0.32)' : 'rgba(255, 250, 230, 0.7)'];
    g.stroke();
  }
  const cuts = (draw: () => void) => {
    if (!p.contrast) {
      // Cut into the wood: the far lip catches the light.
      g.save();
      g.translate(0.6, 1);
      g.fillStyle = g.strokeStyle = dark ? lighter(DARK, 0.2) : 'rgba(255, 248, 224, 0.85)';
      draw();
      g.restore();
    }
    g.fillStyle = g.strokeStyle = ink;
    draw();
  };
  cuts(() => {
    for (const [r, width] of black ? [[39.5, 1.7], [35.8, 1.7]] : [[38, 2.6]]) {
      disc(r);
      g.lineWidth = width;
      g.stroke();
    }
  });
  if (simple) {
    const { solid, cut } = PICTURES[o.kind];
    const path = new Path2D(solid);
    if (cut) path.addPath(new Path2D(cut));
    cuts(() => {
      g.save();
      const k = o.kind === 'horse' ? 0.27 : 0.36;
      g.translate(CX, CY - 8);
      g.scale(k, k);
      g.translate(o.kind === 'horse' ? -63 : -50, o.kind === 'horse' ? -29 : -50);
      g.fill(path, 'evenodd');
      g.restore();
      g.font = '800 20px system-ui, sans-serif';
      [g.textAlign, g.textBaseline] = ['center', 'alphabetic'];
      g.fillText(XIANGQI_LETTERS[o.kind], CX, CY + 27.5);
    });
  } else {
    const path = new Path2D(o.faces![o.side][o.kind]);
    cuts(() => {
      g.save();
      g.translate(CX, CY);
      g.scale(0.265, 0.265);
      // As if cut with a blade after a brush: a font's thin strokes would vanish on a small piece.
      g.lineWidth = p.contrast ? 11 : 9;
      g.fill(path);
      g.stroke(path);
      g.restore();
    });
  }
  g.restore();
}
