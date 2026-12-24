// A die seen from above, painted like the pieces in pieces.ts.
import type { G, Paint } from './paint.ts';
import { darker, lighter } from './pieces.ts';

const [L, M, R] = [0.26, 0.5, 0.74];
const SPOTS: Record<number, [number, number][]> = {
  1: [[M, M]],
  2: [[L, L], [R, R]],
  3: [[L, L], [M, M], [R, R]],
  4: [[L, L], [R, L], [L, R], [R, R]],
  5: [[L, L], [R, L], [M, M], [L, R], [R, R]],
  6: [[L, L], [R, L], [L, M], [R, M], [L, R], [R, R]],
};

/** A die with `face` up: spots on one with six sides, a number on any other, and nothing on one nobody has rolled (`face` 0). */
export function die(g: G, w: number, h: number, o: { face: number; faces?: number; colour?: string; ink?: string }, p: Paint): void {
  const s = Math.min(w, h);
  const colour = o.colour ?? '#f6efe0';
  const ink = o.ink ?? '#241d18';
  g.save();
  g.beginPath();
  g.roundRect(0, 0, w, h, s * 0.2);
  g.fillStyle = colour;
  g.fill();
  if (p.contrast) {
    [g.lineWidth, g.strokeStyle] = [s * 0.05, ink];
    g.stroke();
  } else {
    g.save();
    g.clip();
    // The edges are rounded over, so the side's flat top is lighter than the rim and the lamp catches the upper left.
    const rim = g.createLinearGradient(0, 0, w, h);
    rim.addColorStop(0, lighter(colour, 0.5));
    rim.addColorStop(0.5, darker(colour, 0.06));
    rim.addColorStop(1, darker(colour, 0.34));
    g.fillStyle = rim;
    g.fillRect(0, 0, w, h);
    g.beginPath();
    g.roundRect(w * 0.07, h * 0.07, w * 0.86, h * 0.86, s * 0.22);
    const top = g.createLinearGradient(0, 0, w, h);
    top.addColorStop(0, lighter(colour, 0.3));
    top.addColorStop(1, darker(colour, 0.05));
    g.fillStyle = top;
    g.fill();
    g.restore();
  }
  if (o.face > 0 && (o.faces ?? 6) === 6) {
    const r = s * (o.face === 1 ? 0.12 : 0.088);
    for (const [x, y] of SPOTS[o.face] ?? []) {
      g.beginPath();
      g.arc(x * w, y * h, r, 0, Math.PI * 2);
      g.fillStyle = ink;
      g.fill();
      if (p.contrast) continue;
      // Drilled in: the far lip of each spot catches the lamp.
      g.beginPath();
      g.arc(x * w, y * h, r, Math.PI * 0.05, Math.PI * 0.45);
      [g.lineWidth, g.strokeStyle] = [s * 0.02, 'rgba(255, 255, 255, 0.55)'];
      g.stroke();
    }
  } else if (o.face > 0) {
    [g.fillStyle, g.textAlign, g.textBaseline, g.font] = [ink, 'center', 'middle', `700 ${s * 0.56}px Georgia, "Times New Roman", serif`];
    g.fillText(String(o.face), w / 2, h * 0.53, w * 0.8);
    // 6 and 9 look alike on a die that lies turned.
    if (o.face === 6 || o.face === 9) g.fillRect(w * 0.38, h * 0.79, w * 0.24, s * 0.045);
  }
  g.restore();
}
