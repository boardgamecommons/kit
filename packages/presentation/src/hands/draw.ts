// Paints another player's hand reaching in from their seat, in their seat's colour and with its shape on the cuff.
import { SEAT_SHAPES } from '@boardgamecommons/core';
import { token } from '../scene.ts';
import type { HandPose, Ripple, ShownHand } from './hands.ts';
import type { XY } from './touch.ts';

type Ctx = CanvasRenderingContext2D;
export interface Glove { main: string; light: string; deep: string; edge: string; ink: string; shape: string }

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const mix = (a: string, b: string, t: number) => `#${rgb(a).map((v, i) => Math.round(v + (rgb(b)[i] - v) * t).toString(16).padStart(2, '0')).join('')}`;
const light = (hex: string) => {
  const [r, g, b] = rgb(hex);
  return (r * 0.299 + g * 0.587 + b * 0.114) / 255;
};

/** A seat's glove. Its edge is always the far side of its colour, so it shows on a pale board and on a dark one. */
export function glove(seatIndex: number, contrast: boolean): Glove {
  const i = seatIndex % SEAT_SHAPES.length;
  const seat = token(`--bgc-seat-${i}`);
  const main = /^#[0-9a-f]{6}$/i.test(seat) ? seat : '#7fb0ec';
  const pale = light(main) > 0.45;
  const edge = pale ? mix(main, '#000000', contrast ? 1 : 0.8) : mix(main, '#ffffff', contrast ? 1 : 0.85);
  return { main, light: contrast ? main : mix(main, '#ffffff', 0.45), deep: contrast ? main : mix(main, '#000000', 0.32), edge, ink: pale ? '#000000' : '#ffffff', shape: SEAT_SHAPES[i] };
}

// One hand, many poses: each finger is an angle and a length, in palms. The wrist is the origin and the fingers point up.
const POSES: Record<HandPose, { thumb: [number, number]; fingers: [number, number][] }> = {
  open: { thumb: [-0.95, 0.5], fingers: [[-0.2, 0.72], [-0.06, 0.8], [0.08, 0.76], [0.24, 0.62]] },
  point: { thumb: [-0.55, 0.22], fingers: [[0, 0.88], [0.02, 0.16], [0.04, 0.14], [0.08, 0.12]] },
  fist: { thumb: [0.7, 0.2], fingers: [[-0.05, 0.14], [0, 0.17], [0.03, 0.15], [0.07, 0.11]] },
};
const ROOTS = [-0.23, -0.08, 0.07, 0.22];
/** From the wrist to what touches the table, and how far the pointing finger sits to one side. */
const LENGTH: Record<HandPose, number> = { point: 1.42, fist: 0.55, open: 0.7 };
const ASIDE = 0.23;
const SLEEVE = 1.5;

function bones(g: Ctx, pose: HandPose, extra: number): void {
  const p = POSES[pose];
  p.fingers.forEach(([angle, length], i) => {
    g.lineWidth = 0.155 - i * 0.007 + extra;
    g.beginPath();
    g.moveTo(ROOTS[i], -0.45);
    g.lineTo(ROOTS[i] + Math.sin(angle) * length, -0.47 - Math.cos(angle) * length);
    g.stroke();
  });
  g.lineWidth = 0.17 + extra;
  g.beginPath();
  g.moveTo(-0.17, -0.2);
  g.lineTo(-0.24 + Math.sin(p.thumb[0]) * p.thumb[1], -0.3 - Math.cos(p.thumb[0]) * p.thumb[1]);
  g.stroke();
  g.beginPath();
  g.roundRect(-0.3 - extra / 2, -0.55 - extra / 2, 0.6 + extra, 0.6 + extra, 0.17);
  g.fill();
}

/** The sleeve fades out behind the hand instead of reaching all the way to the seat, so it covers as little of the table as it can. */
function sleeve(g: Ctx, colour: string, width: number): void {
  const fade = g.createLinearGradient(0, 0.1, 0, SLEEVE);
  fade.addColorStop(0, colour);
  fade.addColorStop(1, `${colour}00`);
  g.fillStyle = fade;
  g.fillRect(-width / 2, 0, width, SLEEVE);
}

/** Draws a hand with its fingertip, knuckles or palm on its place. `size` is the palm in the canvas's units. */
export function paintHand(g: Ctx, h: ShownHand, from: XY, size: number, c: Glove): void {
  const angle = Math.atan2(h.x - from.x, -(h.y - from.y));
  g.save();
  g.lineCap = g.lineJoin = 'round';
  g.translate(h.x, h.y);
  const pose = () => {
    g.rotate(angle);
    g.scale(size, size);
    g.translate(h.pose === 'point' ? ASIDE : 0, LENGTH[h.pose]);
    g.rotate((h.rock * Math.PI) / 180);
  };
  g.save();
  g.globalAlpha = h.alpha * 0.28;
  g.translate(size * (0.08 + h.lift * 0.25), size * (0.12 + h.lift * 0.5));
  pose();
  g.strokeStyle = g.fillStyle = '#000000';
  bones(g, h.pose, 0.07);
  g.restore();

  g.globalAlpha = h.alpha;
  g.translate(0, -h.lift * size * 0.5);
  pose();
  sleeve(g, c.edge, 0.62);
  sleeve(g, c.deep, 0.52);
  g.strokeStyle = g.fillStyle = c.edge;
  bones(g, h.pose, 0.08);
  const skin = g.createLinearGradient(-0.4, -1.2, 0.4, 0.1);
  skin.addColorStop(0, c.light);
  skin.addColorStop(0.5, c.main);
  skin.addColorStop(1, c.deep);
  g.strokeStyle = g.fillStyle = skin;
  bones(g, h.pose, 0);
  g.fillStyle = c.edge;
  g.beginPath();
  g.roundRect(-0.35, -0.08, 0.7, 0.42, 0.1);
  g.fill();
  g.fillStyle = c.main;
  g.beginPath();
  g.roundRect(-0.31, -0.04, 0.62, 0.34, 0.07);
  g.fill();
  // The seat's shape stays upright, however the hand comes in.
  g.translate(0, 0.13);
  g.rotate(-angle - (h.rock * Math.PI) / 180);
  g.scale(0.01, 0.01);
  g.fillStyle = c.ink;
  g.font = '30px system-ui, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(c.shape, 0, 0);
  g.restore();
}

/** A knock spreading over the table. */
export function paintRipple(g: Ctx, r: Ripple, size: number, c: Glove): void {
  g.save();
  for (const late of [0, 0.2]) {
    const k = (r.age - late) / (1 - late);
    if (k <= 0) continue;
    const radius = size * (0.3 + (1 - (1 - k) ** 3) * 1.5);
    g.globalAlpha = 1 - k;
    for (const [colour, width] of [[c.edge, 0.14], [c.main, 0.07]] as const) {
      g.strokeStyle = colour;
      g.lineWidth = size * width * (1.4 - k);
      g.beginPath();
      g.arc(r.x, r.y, radius, 0, Math.PI * 2);
      g.stroke();
    }
  }
  g.restore();
}
