// Drawing a painted table on a plain 2D canvas: the Compatibility renderer draws each frame with these, and a picture of the final board
// is one such frame.
import type { Pose } from './motion.ts';
import { HAZE, SHADOW, softShadow, SPILL, spotIn, type Paintings, type TableArt } from './paint.ts';
import type { Scene } from './scene.ts';

/** Where a piece's shadow falls, seen from the piece. The lamp is up and to the left: a higher piece throws its shadow further away. A die that
 * spins keeps its shadow on the side away from the lamp. */
export function fall(p: Pose, height: number): [number, number] {
  let [x, y] = [height * 0.8 + p.up * 0.22, 1.5 + height * 1.6 + p.up * 0.5];
  if (!p.edge?.shadow) return [x, y];
  const [c, s] = [Math.cos((p.tilt * Math.PI) / 180), Math.sin((p.tilt * Math.PI) / 180)];
  // From the table right under the die, which motion.ts holds straight above it.
  [x, y] = [x + s * p.up, y + p.up - c * p.up];
  return [x * c + y * s + p.edge.shadow.off, y * c - x * s];
}

const cos = (deg: number) => Math.cos((deg * Math.PI) / 180);

/** Under a lifted card the contact shadow softens into a wider pool of shade. */
export function contact(w: number, h: number, turn: number, up: number) {
  const rise = Math.max(0, up);
  const pad = 3.5 + rise * 0.36;
  const wide = w * Math.max(0.1, turn) + 2 * pad;
  return { x: 0.5 - wide / 2, y: 1.5 - h / 2 - pad, w: wide, h: h + 2 * pad, scale: 0.14 + rise * 0.009, alpha: 0.5 / (1 + rise / 7) };
}

/** Draws one piece and its shadow, and returns the look it used. */
export function drawPiece<S extends Scene>(g: CanvasRenderingContext2D, art: TableArt<S>, paintings: Paintings<S>, p: Pose, contrast: boolean): string {
  const item = p.item as S['items'][number];
  const thick = art.height?.(item) ?? 1;
  const look = paintings.look(p);
  g.save();
  g.translate(p.x, p.y);
  g.rotate((p.tilt * Math.PI) / 180);
  const near = p.scale * (1 + p.up / 420);
  // Flat canvas has no perspective, so a leaning card is only narrower and shorter.
  const turn = Math.max(0.02, p.turn * cos(p.lean?.y ?? 0));
  const tall = cos(p.lean?.x ?? 0);
  g.globalAlpha = p.alpha;
  if (thick > 0 && !contrast && p.edge?.shadow !== null) {
    const cut = art.cut?.(item);
    const spread = (cut ? HAZE : 5 + thick * 3) + p.up * 0.35;
    const [w, h] = [(item.w + spread * 2) * p.scale * (p.edge?.shadow?.wide ?? Math.max(0.1, turn)), (item.h + spread * 2) * p.scale];
    g.globalAlpha = (p.alpha * 0.62) / (1 + p.up / 44);
    const [fx, fy] = fall(p, thick);
    const [x, y] = [fx - w / 2, fy - h / 2];
    if (cut) g.drawImage(paintings.cast(item, look, p.pointed), x, y, w, h);
    else nine(g, softShadow(), x, y, w, h, Math.max(0.22, Math.min(0.6, Math.min(item.w, item.h) / 130)));
    if (p.lean) {
      const c = contact(item.w, item.h, turn, p.up);
      g.globalAlpha = p.alpha * c.alpha;
      nine(g, softShadow(), c.x, c.y, c.w, c.h, c.scale);
    }
    g.globalAlpha = p.alpha;
  }
  const [w, h] = [(item.w + SPILL * 2) * near * turn, (item.h + SPILL * 2) * near * tall];
  g.drawImage(paintings.piece(item, look, p.pointed), -w / 2, -p.up - h / 2, w, h);
  if (p.edge && !contrast) {
    const [sw, sh] = [item.w * near * turn, item.h * near];
    g.beginPath();
    g.roundRect(-sw / 2, -p.up - sh / 2, sw, sh, [Math.min(sw, sh) * 0.2]);
    g.globalAlpha = p.alpha * p.edge.shade;
    g.fillStyle = '#000';
    g.fill();
  }
  g.restore();
  return look;
}

/** The Scene's lit line, such as a winning chain. */
export function drawPath(g: CanvasRenderingContext2D, scene: Scene): void {
  if (!scene.path) return;
  g.beginPath();
  for (const p of scene.path.through.map((s) => spotIn(scene, s))) if (p) g.lineTo(p.x, p.y);
  [g.lineCap, g.lineJoin, g.lineWidth, g.strokeStyle] = ['round', 'round', (scene.path.width ?? 9) * 0.7, scene.path.colour ?? '#ffe2a0'];
  g.stroke();
}

/** Draws `src` stretched to a box with its corners kept at `k` scale. */
function nine(g: CanvasRenderingContext2D, src: HTMLCanvasElement, x: number, y: number, w: number, h: number, k: number): void {
  const s = SHADOW.slice;
  const mid = SHADOW.size - s * 2;
  const c = Math.min(s * k, w / 2, h / 2);
  const cols = [[0, s, x, c], [s, mid, x + c, w - 2 * c], [s + mid, s, x + w - c, c]];
  const rows = [[0, s, y, c], [s, mid, y + c, h - 2 * c], [s + mid, s, y + h - c, c]];
  for (const [sx, sw, dx, dw] of cols) for (const [sy, sh, dy, dh] of rows) if (dw > 0 && dh > 0) g.drawImage(src, sx, sy, sw, sh, dx, dy, dw, dh);
}
