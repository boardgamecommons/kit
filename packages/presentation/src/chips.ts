// Chips: how an amount is made up, how the stacks stand, and how they look. A chip's value is written on it and its edge has its own
// number of marks, so it never depends on colour. For points and scores as much as for a pot.
import type { G, Paint } from './paint.ts';
import { darker, lighter } from './pieces.ts';

export interface ChipStack { value: number; count: number }

const COLOURS = ['#e9e2d0', '#b3202e', '#1c6b3c', '#23395d', '#6b3fa0', '#c98a1b'];
/** The usual values, smallest first. */
export const CHIPS: readonly number[] = [1, 5, 25, 100, 500, 1000];

/** Makes up an amount from as few chips as it can, the largest first. No stack is taller than `tall`. The smallest value has to divide it. */
export function chipStacks(amount: number, values: readonly number[] = CHIPS, tall = 10): ChipStack[] {
  if (!Number.isInteger(amount) || amount < 0) throw new Error(`chips cannot make ${amount}`);
  const out: ChipStack[] = [];
  let left = amount;
  for (const value of [...values].sort((a, b) => b - a)) {
    for (let count = Math.floor(left / value); count > 0; count -= tall) out.push({ value, count: Math.min(tall, count) });
    left %= value;
  }
  if (left) throw new Error(`${left} is left over from ${amount}`);
  return out;
}

/** The stacks counted in words, for a label: "135: 1 of 100, 1 of 25, 2 of 5". */
export function chipWords(stacks: readonly ChipStack[]): string {
  const by = new Map<number, number>();
  for (const s of stacks) by.set(s.value, (by.get(s.value) ?? 0) + s.count);
  const total = stacks.reduce((sum, s) => sum + s.value * s.count, 0);
  return [...by].reduce((words, [value, count], i) => `${words}${i ? ', ' : ': '}${count} of ${value}`, String(total));
}

const LIE = 0.62;
const RISE = 0.13;
/** How tall a stack's item is for its width. */
export const chipTall = (count: number, w: number): number => w * (LIE + RISE * count);

/** Sets stacks side by side in a row, centred on `x`, each standing on `bottom`, and never wider than `width`. */
export function chipRow(stacks: readonly ChipStack[], o: { x: number; bottom: number; width: number; size: number }): { x: number; y: number; w: number; h: number }[] {
  const w = Math.min(o.size, o.width / Math.max(1, stacks.length * 1.08));
  const long = stacks.length * w * 1.08 - w * 0.08;
  return stacks.map((s, i) => ({ x: o.x - long / 2 + i * w * 1.08, y: o.bottom - chipTall(s.count, w), w, h: chipTall(s.count, w) }));
}

/** Paints a stack of `count` chips, seen from in front and above, in a box `chipTall` high. `values` are the ones in play, for its colour. */
export function chips(g: G, w: number, h: number, { value, count }: ChipStack, p: Paint, values: readonly number[] = CHIPS): void {
  const rank = Math.max(0, [...values].sort((a, b) => a - b).indexOf(value));
  const colour = p.contrast ? '#ffffff' : COLOURS[rank % COLOURS.length];
  const [rx, ry, rise] = [w * 0.48, (w * LIE) / 2 - w * 0.02, w * RISE];
  const ink = p.contrast || rank % COLOURS.length === 0 ? '#1f2430' : '#ffffff';
  const oval = (y: number, k = 1) => {
    g.beginPath();
    g.ellipse(w / 2, y, rx * k, ry * k, 0, 0, Math.PI * 2);
  };
  g.save();
  const floor = h - ry - w * 0.02;
  for (let i = 0; i < count; i++) {
    const y = floor - i * rise;
    // The side, then the face over it.
    g.beginPath();
    g.ellipse(w / 2, y, rx, ry, 0, 0, Math.PI);
    g.ellipse(w / 2, y - rise, rx, ry, 0, Math.PI, 0, true);
    g.closePath();
    g.fillStyle = p.contrast ? '#ffffff' : darker(colour, 0.22);
    g.fill();
    if (!p.contrast) {
      g.save();
      g.clip();
      g.fillStyle = rank % COLOURS.length === 0 ? '#23395d' : '#f6efdf';
      for (let k = 0; k <= 3 + rank; k++) {
        const a = (Math.PI * (k + 0.5)) / (4 + rank);
        const x = w / 2 + Math.cos(a) * rx;
        g.fillRect(x - w * 0.045, y - rise, w * 0.09 * (0.35 + Math.sin(a) * 0.65), rise + ry * 1.1);
      }
      g.restore();
    }
    [g.lineWidth, g.strokeStyle] = [p.contrast ? Math.max(1.5, w * 0.03) : w * 0.014, p.contrast ? '#000000' : 'rgba(0, 0, 0, 0.45)'];
    g.stroke();
  }
  const top = floor - count * rise;
  oval(top);
  if (p.contrast) g.fillStyle = '#ffffff';
  else {
    const lit = g.createLinearGradient(0, top - ry, w, top + ry);
    lit.addColorStop(0, lighter(colour, 0.22));
    lit.addColorStop(1, darker(colour, 0.1));
    g.fillStyle = lit;
  }
  g.fill();
  [g.lineWidth, g.strokeStyle] = [p.contrast ? Math.max(1.5, w * 0.03) : w * 0.014, p.contrast ? '#000000' : 'rgba(0, 0, 0, 0.45)'];
  g.stroke();
  if (!p.contrast) {
    const marks = 6 + rank;
    g.fillStyle = rank % COLOURS.length === 0 ? '#23395d' : '#f6efdf';
    for (let k = 0; k < marks; k++) {
      const [a, b] = [(k / marks) * Math.PI * 2, ((k + 0.42) / marks) * Math.PI * 2];
      g.beginPath();
      g.ellipse(w / 2, top, rx * 0.97, ry * 0.97, 0, a, b);
      g.ellipse(w / 2, top, rx * 0.8, ry * 0.8, 0, b, a, true);
      g.closePath();
      g.fill();
    }
  }
  oval(top, 0.68);
  [g.lineWidth, g.strokeStyle] = [w * 0.018, ink];
  g.stroke();
  const words = value >= 1000 ? `${value / 1000}K` : String(value);
  // Written on the face, so it lies back with it.
  g.translate(w / 2, top);
  g.scale(1, ry / rx);
  g.font = `800 ${w * (words.length > 2 ? 0.3 : 0.42)}px system-ui, sans-serif`;
  [g.fillStyle, g.textAlign, g.textBaseline] = [ink, 'center', 'middle'];
  g.fillText(words, 0, w * 0.02);
  g.restore();
}
