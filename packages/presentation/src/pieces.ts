// Ready-made pieces, painted in code: cards, tiles, stones, sockets and frames. All are lit from the upper left. Each paints from (0, 0) unless it
// takes a centre, and each has a plain High Contrast form. Use them in a TableArt, or read them as examples and paint your own.
import type { G, Paint } from './paint.ts';
import type { Material } from './materials.ts';
import { HC_MARK } from './scene.ts';
import { scaleFontSize } from './text-scale.ts';

const mix = (hex: string, to: string, k: number): string => {
  const [a, b] = [hex, to].map((h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)));
  return `#${a.map((v, i) => Math.round(v + (b[i] - v) * k).toString(16).padStart(2, '0')).join('')}`;
};
/** A #rrggbb colour moved towards white. */
export const lighter = (hex: string, k: number): string => mix(hex, '#ffffff', k);
/** A #rrggbb colour moved towards black. */
export const darker = (hex: string, k: number): string => mix(hex, '#000000', k);

const box = (g: G, x: number, y: number, w: number, h: number, r: number | number[]) => {
  g.beginPath();
  g.roundRect(x, y, w, h, r);
};

/** Outlines a piece that may be played (`legal`) or has been chosen, never by colour alone: chosen is thicker and has a second line. */
export function outline(g: G, w: number, h: number, o: { radius?: number; state: 'legal' | 'chosen'; colour?: string }, p: Paint): void {
  const r = o.radius ?? 10;
  const chosen = o.state === 'chosen';
  g.save();
  if (p.contrast) {
    box(g, -2, -2, w + 4, h + 4, r + 2);
    [g.lineWidth, g.strokeStyle] = [10, HC_MARK.halo];
    g.stroke();
    [g.lineWidth, g.strokeStyle] = [chosen ? 5 : 3, chosen ? HC_MARK.chosen : HC_MARK.legal];
    g.stroke();
  } else {
    const c = o.colour ?? (chosen ? '#ffcf5c' : '#f4e3b2');
    [g.shadowColor, g.shadowBlur] = [c, chosen ? 7 * p.scale : 0];
    box(g, -2, -2, w + 4, h + 4, r + 2);
    [g.lineWidth, g.strokeStyle, g.globalAlpha] = [chosen ? 4 : 1.75, c, chosen ? 1 : 0.75];
    g.stroke();
    if (chosen) {
      [g.shadowBlur, g.lineWidth, g.strokeStyle, g.globalAlpha] = [0, 1.25, darker(c, 0.62), 0.8];
      box(g, 1, 1, w - 2, h - 2, Math.max(0, r - 1));
      g.stroke();
    }
  }
  g.restore();
}

/** `outline` for a piece of any shape: trace the shape, call this, then paint the piece over it. */
export function contour(g: G, state: 'legal' | 'chosen', p: Paint, colour = state === 'chosen' ? '#ffcf5c' : '#fff3c9'): void {
  const chosen = state === 'chosen';
  g.save();
  g.lineJoin = 'round';
  if (p.contrast) {
    [g.lineWidth, g.strokeStyle] = [16, HC_MARK.halo];
    g.stroke();
    [g.lineWidth, g.strokeStyle] = [chosen ? 11 : 7, chosen ? HC_MARK.chosen : HC_MARK.legal];
  } else {
    [g.lineWidth, g.strokeStyle] = [chosen ? 13 : 9, 'rgba(48, 28, 10, 0.7)'];
    g.stroke();
    [g.lineWidth, g.strokeStyle] = [chosen ? 10 : 5, colour];
  }
  g.stroke();
  g.restore();
}

/** A recess cut into the board: dark at the lit edge, light at the far one. `path` traces its shape. */
export function socket(g: G, path: (g: G) => void, o: { colour: string; depth?: number }, p: Paint): void {
  g.save();
  g.beginPath();
  path(g);
  g.fillStyle = o.colour;
  g.fill();
  if (p.contrast) {
    [g.lineWidth, g.strokeStyle] = [1.5, p.dark ? '#ffffff' : '#000000'];
    g.stroke();
  } else {
    const d = o.depth ?? 3;
    // The far lip catches the lamp.
    g.save();
    g.translate(0.8, 1.2);
    [g.lineWidth, g.strokeStyle] = [1.2, 'rgba(255, 244, 220, 0.34)'];
    g.stroke();
    g.restore();
    g.clip();
    [g.shadowColor, g.shadowBlur, g.shadowOffsetX, g.shadowOffsetY] = ['rgba(0, 0, 0, 0.6)', d * 5, d, d * 1.6];
    [g.lineWidth, g.strokeStyle] = [2, 'rgba(0, 0, 0, 0.45)'];
    g.stroke();
  }
  g.restore();
}

/** A raised frame of wood or stone round a board. The inside is left alone. */
export function frame(g: G, x: number, y: number, w: number, h: number, o: { width?: number; radius?: number; material?: Material; tint?: string }, p: Paint): void {
  const t = o.width ?? 18;
  const r = o.radius ?? 16;
  const ring = () => {
    box(g, x, y, w, h, r);
    g.roundRect(x + t, y + t, w - 2 * t, h - 2 * t, Math.max(3, r - t * 0.7));
  };
  g.save();
  if (!p.contrast) {
    // The shadow falls outside only, so the frame may be painted before or after what it holds.
    g.save();
    g.beginPath();
    g.rect(x - 200, y - 200, w + 400, h + 400);
    g.roundRect(x + t, y + t, w - 2 * t, h - 2 * t, Math.max(3, r - t * 0.7));
    g.clip('evenodd');
    [g.shadowColor, g.shadowBlur, g.shadowOffsetX, g.shadowOffsetY] = ['rgba(0, 0, 0, 0.55)', 34 * p.scale, 6 * p.scale, 16 * p.scale];
    box(g, x + 2, y + 2, w - 4, h - 4, r);
    g.fillStyle = '#1a100a';
    g.fill();
    g.restore();
  }
  ring();
  g.fillStyle = p.material(o.material ?? 'walnut', o.tint);
  g.fill('evenodd');
  if (p.contrast) {
    [g.lineWidth, g.strokeStyle] = [2, p.dark ? '#ffffff' : '#000000'];
    g.stroke();
  } else {
    // Bevels: light on the outer top edge, dark on the inner one.
    const lit = g.createLinearGradient(x, y, x + w * 0.3, y + h);
    lit.addColorStop(0, 'rgba(255, 226, 180, 0.5)');
    lit.addColorStop(0.5, 'rgba(255, 226, 180, 0.08)');
    lit.addColorStop(1, 'rgba(0, 0, 0, 0.5)');
    box(g, x + 1.2, y + 1.2, w - 2.4, h - 2.4, r - 1);
    [g.lineWidth, g.strokeStyle] = [2.4, lit];
    g.stroke();
    const inner = g.createLinearGradient(x, y, x + w * 0.3, y + h);
    inner.addColorStop(0, 'rgba(0, 0, 0, 0.6)');
    inner.addColorStop(1, 'rgba(255, 226, 180, 0.4)');
    box(g, x + t, y + t, w - 2 * t, h - 2 * t, Math.max(3, r - t * 0.7));
    [g.lineWidth, g.strokeStyle] = [2, inner];
    g.stroke();
  }
  g.restore();
}

/** A glazed ceramic tile with a thick side and a shine. `corners` squares off corners where tiles join: [top left, top right, bottom right, bottom left],
 * and `joined` leaves off the thick lower edge where another tile carries on below. */
export function tile(g: G, w: number, h: number, o: { colour: string; radius?: number; corners?: [number, number, number, number]; side?: number; joined?: boolean }, p: Paint): void {
  const r = o.corners ?? o.radius ?? 10;
  const side = p.contrast ? 0 : (o.side ?? 5);
  g.save();
  if (side && !o.joined) {
    box(g, 0, side * 0.6, w, h, r);
    g.fillStyle = darker(o.colour, 0.45);
    g.fill();
  }
  box(g, 0, -side * 0.4, w, h, r);
  if (p.contrast || o.corners?.includes(0)) g.fillStyle = o.colour;
  else {
    const glaze = g.createLinearGradient(0, 0, w * 0.6, h);
    glaze.addColorStop(0, lighter(o.colour, 0.2));
    glaze.addColorStop(0.45, o.colour);
    glaze.addColorStop(1, darker(o.colour, 0.18));
    g.fillStyle = glaze;
  }
  g.fill();
  if (!p.contrast) {
    g.clip();
    // Glaze pools a little unevenly, and the lamp shows along the top.
    const pool = g.createRadialGradient(w * 0.68, h * 0.72, 0, w * 0.68, h * 0.72, w * 0.7);
    pool.addColorStop(0, 'rgba(0, 0, 0, 0.16)');
    pool.addColorStop(1, 'rgba(0, 0, 0, 0)');
    g.fillStyle = pool;
    g.fillRect(0, -side, w, h + side);
    // A joined tile keeps only that pool: a shine and a rim on each would show the seams.
    if (o.corners?.includes(0)) return g.restore();
    const shine = g.createRadialGradient(w * 0.24, h * 0.08, 0, w * 0.24, h * 0.08, w * 0.62);
    shine.addColorStop(0, 'rgba(255, 255, 255, 0.42)');
    shine.addColorStop(1, 'rgba(255, 255, 255, 0)');
    g.fillStyle = shine;
    g.fillRect(0, -side, w, h + side);
    box(g, 1, 1 - side * 0.4, w - 2, h - 2, r);
    [g.lineWidth, g.strokeStyle] = [1.5, 'rgba(255, 255, 255, 0.35)'];
    g.stroke();
  }
  g.restore();
}

/** A round or square enamel stone, inlaid with its owner's mark so it never depends on colour. */
export function stone(g: G, cx: number, cy: number, r: number, o: { colour: string; shape?: 'round' | 'square'; ink?: string }, p: Paint): void {
  const square = o.shape === 'square';
  const ink = o.ink ?? '#ffffff';
  const body = (k: number, dy: number) => {
    g.beginPath();
    const q = r * k;
    if (square) g.roundRect(cx - q * 0.92, cy - q * 0.92 + dy, q * 1.84, q * 1.84, q * 0.34);
    else g.arc(cx, cy + dy, q, 0, Math.PI * 2);
  };
  g.save();
  if (p.contrast) {
    body(1, 0);
    g.fillStyle = o.colour;
    g.fill();
    [g.lineWidth, g.strokeStyle] = [r * 0.12, p.dark ? '#ffffff' : '#000000'];
    g.stroke();
  } else {
    body(1, r * 0.13);
    g.fillStyle = darker(o.colour, 0.55);
    g.fill();
    body(1, -r * 0.05);
    const dome = g.createRadialGradient(cx - r * 0.38, cy - r * 0.5, r * 0.05, cx, cy, r * 1.25);
    dome.addColorStop(0, lighter(o.colour, 0.6));
    dome.addColorStop(0.28, lighter(o.colour, 0.14));
    dome.addColorStop(0.72, o.colour);
    dome.addColorStop(1, darker(o.colour, 0.4));
    g.fillStyle = dome;
    g.fill();
    // A turned metal collar.
    body(0.8, -r * 0.05);
    [g.lineWidth, g.strokeStyle] = [r * 0.05, 'rgba(255, 255, 255, 0.3)'];
    g.stroke();
  }
  const mark = (width: number, colour: string, dy: number) => {
    g.beginPath();
    if (square) g.rect(cx - r * 0.36, cy - r * 0.36 + dy, r * 0.72, r * 0.72);
    else g.arc(cx, cy + dy, r * 0.4, 0, Math.PI * 2);
    [g.lineWidth, g.strokeStyle] = [width, colour];
    g.stroke();
  };
  const dy = p.contrast ? 0 : -r * 0.05;
  if (!p.contrast) mark(r * 0.17, 'rgba(0, 0, 0, 0.35)', dy + r * 0.06);
  mark(r * 0.16, ink, dy);
  g.restore();
}

/** Blank card stock: thick ivory paper with a cut edge. */
export function cardStock(g: G, w: number, h: number, o: { radius?: number; colour?: string } = {}, p: Paint): void {
  const r = o.radius ?? w * 0.09;
  g.save();
  if (!p.contrast) {
    box(g, 0, 1.6, w, h, r);
    const edge = g.createLinearGradient(0, h, w, h);
    edge.addColorStop(0, '#a18a69');
    edge.addColorStop(0.4, '#deceb1');
    edge.addColorStop(1, '#917956');
    g.fillStyle = edge;
    g.fill();
  }
  box(g, 0, 0, w, h, r);
  g.fillStyle = p.contrast ? '#ffffff' : p.material('paper', o.colour ?? '#faf5e9');
  g.fill();
  if (!p.contrast) {
    const light = g.createLinearGradient(0, 0, w, h);
    light.addColorStop(0, 'rgba(255, 255, 255, 0.55)');
    light.addColorStop(0.5, 'rgba(255, 255, 255, 0)');
    light.addColorStop(1, 'rgba(94, 70, 40, 0.13)');
    g.fillStyle = light;
    g.fill();
  }
  [g.lineWidth, g.strokeStyle] = [p.contrast ? 2 : 0.8, p.contrast ? '#000000' : 'rgba(80, 60, 36, 0.45)'];
  g.stroke();
  g.restore();
}

/** `X` is the joker's own: its pip is a star. */
export type Suit = 'C' | 'D' | 'H' | 'S' | 'X';
export const SUIT_INK: Record<Suit, string> = { C: '#1f2430', S: '#1f2430', D: '#b3202e', H: '#b3202e', X: '#5b2a6e' };

/** A suit pip, `size` high, centred on (cx, cy). Drawn as a shape, so it looks the same in every browser. */
export function pip(g: G, suit: Suit, cx: number, cy: number, size: number, colour = SUIT_INK[suit]): void {
  const s = size / 2;
  g.save();
  g.translate(cx, cy);
  g.beginPath();
  if (suit === 'X') {
    for (let i = 0; i < 10; i++) {
      const [r, a] = [i % 2 ? s * 0.42 : s, (i * Math.PI) / 5];
      g.lineTo(r * Math.sin(a), -r * Math.cos(a));
    }
    g.closePath();
  } else if (suit === 'D') {
    g.moveTo(0, -s);
    g.quadraticCurveTo(s * 0.28, -s * 0.42, s * 0.76, 0);
    g.quadraticCurveTo(s * 0.28, s * 0.42, 0, s);
    g.quadraticCurveTo(-s * 0.28, s * 0.42, -s * 0.76, 0);
    g.quadraticCurveTo(-s * 0.28, -s * 0.42, 0, -s);
  } else if (suit === 'H') {
    g.moveTo(0, s * 0.96);
    g.bezierCurveTo(-s * 0.22, s * 0.46, -s * 0.98, s * 0.12, -s * 0.98, -s * 0.42);
    g.bezierCurveTo(-s * 0.98, -s * 1.06, -s * 0.16, -s * 1.1, 0, -s * 0.46);
    g.bezierCurveTo(s * 0.16, -s * 1.1, s * 0.98, -s * 1.06, s * 0.98, -s * 0.42);
    g.bezierCurveTo(s * 0.98, s * 0.12, s * 0.22, s * 0.46, 0, s * 0.96);
  } else {
    if (suit === 'S') {
      g.moveTo(0, -s);
      g.bezierCurveTo(s * 0.2, -s * 0.5, s * 0.96, -s * 0.14, s * 0.96, s * 0.3);
      g.bezierCurveTo(s * 0.96, s * 0.82, s * 0.24, s * 0.84, s * 0.08, s * 0.4);
      g.lineTo(-s * 0.08, s * 0.4);
      g.bezierCurveTo(-s * 0.24, s * 0.84, -s * 0.96, s * 0.82, -s * 0.96, s * 0.3);
      g.bezierCurveTo(-s * 0.96, -s * 0.14, -s * 0.2, -s * 0.5, 0, -s);
    } else {
      for (const [x, y] of [[0, -0.5], [-0.5, 0.18], [0.5, 0.18]]) {
        g.moveTo(x * s + s * 0.44, y * s);
        g.arc(x * s, y * s, s * 0.44, 0, Math.PI * 2);
      }
      g.moveTo(-s * 0.2, -s * 0.1);
      g.rect(-s * 0.2, -s * 0.2, s * 0.4, s * 0.5);
    }
    // The stalk.
    g.moveTo(0, s * 0.1);
    g.quadraticCurveTo(s * 0.06, s * 0.8, s * 0.36, s);
    g.lineTo(-s * 0.36, s);
    g.quadraticCurveTo(-s * 0.06, s * 0.8, 0, s * 0.1);
  }
  g.fillStyle = colour;
  g.fill();
  g.restore();
}

// Where the pips go on 2 to 10: columns and rows as fractions of the space inside the indices.
const [L, M, R] = [0, 0.5, 1];
const PIPS: Record<string, [number, number][]> = {
  2: [[M, 0], [M, 1]],
  3: [[M, 0], [M, 0.5], [M, 1]],
  4: [[L, 0], [R, 0], [L, 1], [R, 1]],
  5: [[L, 0], [R, 0], [M, 0.5], [L, 1], [R, 1]],
  6: [[L, 0], [R, 0], [L, 0.5], [R, 0.5], [L, 1], [R, 1]],
  7: [[L, 0], [R, 0], [M, 0.25], [L, 0.5], [R, 0.5], [L, 1], [R, 1]],
  8: [[L, 0], [R, 0], [M, 0.25], [L, 0.5], [R, 0.5], [M, 0.75], [L, 1], [R, 1]],
  9: [[L, 0], [R, 0], [L, 0.333], [R, 0.333], [M, 0.5], [L, 0.667], [R, 0.667], [L, 1], [R, 1]],
  10: [[L, 0], [R, 0], [M, 0.167], [L, 0.333], [R, 0.333], [L, 0.667], [R, 0.667], [M, 0.833], [L, 1], [R, 1]],
};
const INDEX_FONT = 'Georgia, "Times New Roman", serif';

/** Half a court card: a bust with its crown, turned about the middle for the other half. */
function court(g: G, rank: string, suit: Suit, w: number, h: number): void {
  const [robe, trim] = { H: ['#b3202e', '#23395d'], D: ['#c4532d', '#2f5d50'], S: ['#23395d', '#b3202e'], C: ['#2f5d50', '#c4532d'], X: ['#5b2a6e', '#2f5d50'] }[suit];
  const [gold, deep, steel] = ['#dca73a', '#1f2430', '#c9ced6'];
  const u = w / 40;
  g.save();
  g.beginPath();
  g.rect(-w / 2, -h / 2, w, h / 2);
  g.clip();
  g.lineJoin = 'round';
  const shape = (pts: number[], fill: string) => {
    g.beginPath();
    for (let i = 0; i < pts.length; i += 2) g.lineTo(pts[i] * u, pts[i + 1] * u);
    g.closePath();
    g.fillStyle = fill;
    g.fill();
    [g.lineWidth, g.strokeStyle] = [0.7 * u, deep];
    g.stroke();
  };
  const dot = (x: number, y: number, r: number, fill: string) => {
    g.beginPath();
    g.arc(x * u, y * u, r * u, 0, Math.PI * 2);
    g.fillStyle = fill;
    g.fill();
    [g.lineWidth, g.strokeStyle] = [0.5 * u, deep];
    g.stroke();
  };
  if (suit === 'X') {
    // The joker: a ruff over a tunic in halves, and a cap of three points with a bell on each.
    shape([-18, 2, -15, -9, 0, -13, 0, 2], robe);
    shape([18, 2, 15, -9, 0, -13, 0, 2], trim);
    shape([-13, -9, -10, -5, -6.5, -8.5, -3.4, -4, 0, -8, 3.4, -4, 6.5, -8.5, 10, -5, 13, -9, 7, -14, -7, -14], '#f6efe0');
    g.beginPath();
    g.ellipse(0, -18.5 * u, 5.6 * u, 6.4 * u, 0, 0, Math.PI * 2);
    g.fillStyle = '#f7e3cb';
    g.fill();
    [g.lineWidth, g.strokeStyle] = [0.7 * u, deep];
    g.stroke();
    for (const x of [-2.2, 2.2]) dot(x, -19, 0.5, deep);
    g.beginPath();
    g.arc(0, -17 * u, 2.8 * u, 0.35, Math.PI - 0.35);
    g.stroke();
    shape([-6.6, -21, -9, -25, -14.5, -25.5, -17, -19, -17.5, -28, -11, -32.5, -4, -30, 0, -24], robe);
    shape([6.6, -21, 9, -25, 14.5, -25.5, 17, -19, 17.5, -28, 11, -32.5, 4, -30, 0, -24], trim);
    shape([-5.5, -22, -4.6, -29, 0, -36, 4.6, -29, 5.5, -22], gold);
    for (const [x, y] of [[-17, -17.6], [17, -17.6], [0, -36]]) dot(x, y, 1.7, gold);
    g.restore();
    return;
  }
  // What each one holds, behind the shoulder: the king a sword, the jack a halberd.
  if (rank === 'K') {
    shape([12.6, -11, 12.6, -31, 14, -34.5, 15.4, -31, 15.4, -11], steel);
    shape([9.6, -13.2, 9.6, -11.2, 18.4, -11.2, 18.4, -13.2], gold);
  } else if (rank === 'J') {
    shape([-14.7, 2, -14.7, -34, -13.3, -34, -13.3, 2], gold);
    shape([-14, -36, -11.6, -31.5, -7.8, -31, -9, -25.5, -13.3, -26.5, -14.7, -26.5, -17.6, -28.5, -16.2, -31.5], steel);
  }
  // Shoulders, and a robe cut to the rank, meeting the other half on the waist line.
  if (rank === 'K') {
    shape([-20, 2, -19, -9, -9, -14, 9, -14, 19, -9, 20, 2], robe);
    // An ermine collar.
    shape([-13, -11.6, -8, -14.6, 8, -14.6, 13, -11.6, 9, -6.4, 0, -4, -9, -6.4], '#f6efe0');
    for (const [x, y] of [[-8, -10.6], [-3.4, -7.4], [3.4, -7.4], [8, -10.6]]) g.fillStyle = deep, g.fillRect((x - 0.45) * u, (y - 0.9) * u, 0.9 * u, 1.8 * u);
    shape([-3, -4.6, 0, 2, 3, -4.6], trim);
  } else if (rank === 'Q') {
    shape([-18, 2, -14, -8, -6, -12.4, 6, -12.4, 14, -8, 18, 2], robe);
    shape([-6, -12.4, -3, -5, 0, -3.4, 3, -5, 6, -12.4], '#f7e3cb');
    for (const [x, y] of [[-4.4, -8.4], [-2.4, -5.6], [0, -4.4], [2.4, -5.6], [4.4, -8.4]]) dot(x, y, 0.85, '#fffaf0');
    for (const s of [-1, 1]) shape([s * 7, -11, s * 10.6, 2, s * 7.4, 2, s * 4.8, -5], trim);
  } else {
    // A tabard in quarters.
    shape([-17, 2, -15, -9, -7, -13, 0, -13, 0, 2], robe);
    shape([17, 2, 15, -9, 7, -13, 0, -13, 0, 2], trim);
    for (const y of [-9, -5, -1]) dot(0, y, 0.95, gold);
  }
  // Hair, face, crown.
  if (rank === 'Q') shape([-8, -11, -9.5, -21, -6, -27, 6, -27, 9.5, -21, 8, -11], gold);
  else if (rank === 'J') shape([-7.5, -14, -8, -24, 8, -24, 7.5, -14], gold);
  else shape([-7.5, -13, -8, -25, 8, -25, 7.5, -13, 0, -8.5], '#8b8f98');
  g.beginPath();
  g.ellipse(0, -19 * u, 5.4 * u, 6.6 * u, 0, 0, Math.PI * 2);
  g.fillStyle = '#f7e3cb';
  g.fill();
  [g.lineWidth, g.strokeStyle] = [0.7 * u, deep];
  g.stroke();
  g.fillStyle = deep;
  for (const x of [-2, 2]) {
    g.beginPath();
    g.arc(x * u, -19.6 * u, 0.65 * u, 0, Math.PI * 2);
    g.fill();
  }
  g.beginPath();
  g.moveTo(0, -19 * u);
  g.lineTo(-0.7 * u, -16.8 * u);
  g.lineTo(0.5 * u, -16.8 * u);
  g.moveTo(-1.5 * u, -15 * u);
  g.lineTo(1.5 * u, -15 * u);
  g.stroke();
  if (rank === 'K') {
    shape([-4.8, -16.4, -2.6, -14.4, 2.6, -14.4, 4.8, -16.4, 3, -10.4, 0, -8.4, -3, -10.4], '#8b8f98');
    shape([-8, -24, -10, -33, -5, -28.5, 0, -35, 5, -28.5, 10, -33, 8, -24], gold);
  } else if (rank === 'Q') {
    shape([-7, -25, -8.5, -31, -4, -28.2, 0, -33, 4, -28.2, 8.5, -31, 7, -25], gold);
    for (const [x, y] of [[-8.5, -31.6], [0, -33.8], [8.5, -31.6]]) {
      g.beginPath();
      g.arc(x * u, y * u, 1.2 * u, 0, Math.PI * 2);
      g.fillStyle = trim;
      g.fill();
    }
    // Her rose.
    g.beginPath();
    g.moveTo(-13 * u, 1 * u);
    g.quadraticCurveTo(-15.4 * u, -8 * u, -14 * u, -16 * u);
    [g.lineWidth, g.strokeStyle] = [1.1 * u, '#2f5d50'];
    g.stroke();
    for (let k = 0; k < 5; k++) dot(-14 + 2.1 * Math.cos(k * 1.257), -18 + 2.1 * Math.sin(k * 1.257), 1.7, k % 2 ? '#d9485a' : '#c23246');
    dot(-14, -18, 1.3, gold);
  } else {
    shape([-8.4, -23.4, -7.6, -29, 6, -30.6, 9.4, -24.4], robe);
    g.beginPath();
    g.moveTo(6 * u, -29 * u);
    g.quadraticCurveTo(15 * u, -36 * u, 13.5 * u, -24 * u);
    [g.lineWidth, g.strokeStyle] = [1.5 * u, gold];
    g.stroke();
  }
  g.restore();
}

/** A full French-suited playing card, with real pip layouts and drawn courts. The joker has the suit `X` and no rank. */
export function playingCard(g: G, w: number, h: number, card: { rank: string; suit: Suit }, p: Paint): void {
  const { rank, suit } = card;
  const ink = p.contrast ? (suit === 'D' || suit === 'H' ? '#8f0f0a' : '#000000') : SUIT_INK[suit];
  cardStock(g, w, h, {}, p);
  g.save();
  const index = () => {
    g.fillStyle = ink;
    g.textAlign = 'center';
    g.textBaseline = 'alphabetic';
    g.font = `700 ${w * 0.255}px ${INDEX_FONT}`;
    if (suit === 'X') return pip(g, suit, w * 0.135, h * 0.12, w * 0.2, ink);
    g.fillText(rank, w * 0.135, h * 0.158, w * 0.2);
    pip(g, suit, w * 0.135, h * 0.225, w * 0.14, ink);
  };
  const upsideDown = (draw: () => void) => {
    g.save();
    g.translate(w, h);
    g.rotate(Math.PI);
    draw();
    g.restore();
  };
  index();
  upsideDown(index);
  if (rank === 'A') {
    pip(g, suit, w / 2, h / 2, w * (suit === 'S' ? 0.62 : 0.48), ink);
    if (suit === 'S' && !p.contrast) pip(g, 'S', w / 2, h * 0.49, w * 0.2, '#dca73a');
  } else if (PIPS[rank]) {
    const [x0, x1, y0, y1] = [w * 0.385, w * 0.615, h * 0.16, h * 0.84];
    const size = w * (Number(rank) > 8 ? 0.17 : 0.195);
    for (const [x, y] of PIPS[rank]) {
      const [px, py] = [x0 + (x1 - x0) * x, y0 + (y1 - y0) * y];
      if (y > 0.5) upsideDown(() => pip(g, suit, w - px, h - py, size, ink));
      else pip(g, suit, px, py, size, ink);
    }
  } else {
    const [cw, ch] = [w * 0.6, h * 0.8];
    box(g, (w - cw) / 2, (h - ch) / 2, cw, ch, w * 0.03);
    g.fillStyle = p.contrast ? '#ffffff' : '#fdf6e4';
    g.fill();
    [g.lineWidth, g.strokeStyle] = [w * 0.012, ink];
    g.stroke();
    g.save();
    g.clip();
    g.translate(w / 2, h / 2);
    for (const turn of [0, Math.PI]) {
      g.save();
      g.rotate(turn);
      court(g, rank, suit, cw, ch);
      g.restore();
    }
    g.restore();
    if (suit === 'X') return g.restore();
    pip(g, suit, w * 0.29, h * 0.2, w * 0.13, ink);
    upsideDown(() => pip(g, suit, w * 0.29, h * 0.2, w * 0.13, ink));
  }
  g.restore();
}

/** An engraved card back: a guilloche rosette inside a double border. */
export function cardBack(g: G, w: number, h: number, o: { colour?: string; line?: string } = {}, p: Paint): void {
  const colour = o.colour ?? '#7a1f2b';
  const line = o.line ?? '#f0d9a4';
  cardStock(g, w, h, {}, p);
  g.save();
  const m = w * 0.07;
  box(g, m, m, w - 2 * m, h - 2 * m, w * 0.05);
  g.fillStyle = colour;
  g.fill();
  g.clip();
  [g.strokeStyle, g.lineWidth, g.globalAlpha] = [line, Math.max(0.5, w * 0.008), p.contrast ? 1 : 0.55];
  if (!p.contrast)
    for (const [cy, turn] of [[h * 0.5, 0], [h * 0.12, 0.13], [h * 0.88, 0.13]])
      for (let k = 0; k < 18; k++) {
        g.beginPath();
        g.ellipse(w / 2, cy, w * 0.36, w * 0.13, turn + (k / 18) * Math.PI, 0, Math.PI * 2);
        g.stroke();
      }
  g.globalAlpha = 1;
  box(g, m * 1.7, m * 1.7, w - 3.4 * m, h - 3.4 * m, w * 0.03);
  g.lineWidth = w * 0.016;
  g.stroke();
  g.restore();
}

/** A held hand seen from the other side: `n` backs in a fan. `back` paints one card's back; the default is `cardBack`. */
export function cardFan(g: G, w: number, h: number, n: number, p: Paint, back: (g: G, w: number, h: number, p: Paint) => void = (g, w, h, p) => cardBack(g, w, h, {}, p)): void {
  const ch = h * 0.8;
  const cw = ch * 0.7;
  const spread = Math.min(50, n * 5.4, 19 * w / h);
  // A narrow box closes the fan up rather than letting it spill.
  const slide = Math.min(w * 0.24, Math.max(0, w - cw * 1.7) * 0.42);
  for (let i = 0; i < n; i++) {
    const t = n > 1 ? i / (n - 1) - 0.5 : 0;
    g.save();
    g.translate(w / 2 + t * slide, h * 1.62);
    g.rotate((t * spread * Math.PI) / 180);
    g.translate(-cw / 2, -h * 1.58);
    if (!p.contrast) {
      g.save();
      [g.shadowColor, g.shadowBlur, g.shadowOffsetX] = ['rgba(0, 0, 0, 0.45)', 5 * p.scale, -1.5 * p.scale];
      g.fillStyle = '#000';
      box(g, 1, 1, cw - 2, ch - 2, cw * 0.09);
      g.fill();
      g.restore();
    }
    back(g, cw, ch, p);
    g.restore();
  }
}

/** Printed words, centred on `cx` from `top` down: they wrap to `width` and shrink until they fit in `height`. Returns the height they took. */
export function words(g: G, text: string, o: { cx: number; top: number; width: number; height: number; size: number; colour: string; font?: string; weight?: number }, p: Paint): number {
  const lines: string[] = [];
  let size = scaleFontSize(o.size, p.textScale);
  for (;;) {
    g.font = `${o.weight ?? 400} ${size}px ${o.font ?? 'system-ui, sans-serif'}`;
    lines.length = 0;
    let line = '';
    for (const word of text.split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word;
      if (line && g.measureText(next).width > o.width) lines.push(line), (line = word);
      else line = next;
    }
    if (line) lines.push(line);
    const fits = lines.length * size * 1.22 <= o.height && lines.every((l) => g.measureText(l).width <= o.width);
    if (fits || size < 5) break;
    size *= 0.93;
  }
  [g.fillStyle, g.textAlign, g.textBaseline] = [o.colour, 'center', 'alphabetic'];
  lines.forEach((l, i) => g.fillText(l, o.cx, o.top + size * (0.92 + i * 1.22), o.width));
  return lines.length * size * 1.22;
}
