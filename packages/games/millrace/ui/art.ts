// Millrace's look: a wet green hillside at dusk, ponds walled in field stone, timber mills with turning wheels, and cards that are storm on
// one half and parchment on the other. Every mill has its own colour and its own letter, so neither has to be read alone.
import { cardStock, darker, lighter, outline, words, type G, type Paint, type TableArt } from '@boardgamecommons/presentation';
import { LETTERS } from '../src/valley.ts';
import { TINT, type MillScene, type Thing } from './model.ts';

const SERIF = 'Georgia, "Times New Roman", serif';
const STORM = '#33506b';
const WATER = '#4ea3d8';
const PRINT = '#2a2018';
const line = (p: Paint) => (p.dark ? '#ffffff' : '#000000');
const ground = (p: Paint) => (p.dark ? '#000000' : '#ffffff');

function box(g: G, x: number, y: number, w: number, h: number, r: number | number[], fill: string | CanvasPattern | CanvasGradient): void {
  g.beginPath();
  g.roundRect(x, y, w, h, r);
  g.fillStyle = fill;
  g.fill();
}

function stroke(g: G, width: number, colour: string): void {
  [g.lineWidth, g.strokeStyle, g.lineCap, g.lineJoin] = [width, colour, 'round', 'round'];
  g.stroke();
}

function drop(g: G, x: number, y: number, r: number, fill: string, edge?: string): void {
  g.beginPath();
  g.moveTo(x, y - r * 1.5);
  g.bezierCurveTo(x + r * 0.4, y - r * 0.7, x + r, y - r * 0.2, x + r, y + r * 0.25);
  g.arc(x, y + r * 0.25, r, 0, Math.PI);
  g.bezierCurveTo(x - r, y - r * 0.2, x - r * 0.4, y - r * 0.7, x, y - r * 1.5);
  g.fillStyle = fill;
  g.fill();
  if (edge) stroke(g, Math.max(1, r * 0.2), edge);
}

/** A mill's letter on its colour. */
function seal(g: G, mill: number, x: number, y: number, r: number, p: Paint): void {
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.fillStyle = p.contrast ? ground(p) : TINT[mill];
  g.fill();
  stroke(g, Math.max(1.2, r * 0.13), p.contrast ? line(p) : darker(TINT[mill], 0.55));
  [g.font, g.fillStyle, g.textAlign, g.textBaseline] = [`700 ${r * 1.3}px ${SERIF}`, p.contrast ? line(p) : '#17110a', 'center', 'middle'];
  g.fillText(LETTERS[mill], x, y + r * 0.08);
}

function sun(g: G, x: number, y: number, r: number, colour: string): void {
  g.beginPath();
  g.arc(x, y, r * 0.55, 0, Math.PI * 2);
  g.fillStyle = colour;
  g.fill();
  g.beginPath();
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    g.moveTo(x + Math.cos(a) * r * 0.78, y + Math.sin(a) * r * 0.78);
    g.lineTo(x + Math.cos(a) * r * 1.1, y + Math.sin(a) * r * 1.1);
  }
  stroke(g, r * 0.16, colour);
}

/** The rain a card brings, in a box: drops in a row over the letter of the pond they fall on, or a sun. */
function rain(g: G, x: number, y: number, w: number, h: number, on: number, n: number, p: Paint): void {
  const ink = p.contrast ? line(p) : '#bfe3ff';
  const cx = x + w / 2;
  if (!n) return sun(g, cx, y + h / 2, Math.min(w, h) * 0.26, p.contrast ? line(p) : '#ffd98a');
  const r = Math.min(w * 0.11, h * 0.13);
  for (let i = 0; i < n; i++) drop(g, cx + (i - (n - 1) / 2) * r * 2.5, y + h * 0.27, r, ink);
  seal(g, on, cx, y + h * 0.7, Math.min(w * 0.22, h * 0.21), p);
}

function card(g: G, t: Extract<Thing, { kind: 'card' }>, p: Paint): void {
  const { w, h } = t;
  const radius = t.small ? 5 : 10;
  if (p.contrast) box(g, 0, 0, w, h, radius, ground(p)), stroke(g, 2, line(p));
  else cardStock(g, w, h, { radius, colour: t.front ? '#efe2c2' : STORM }, p);
  // The storm half is the whole of a card you can't read.
  const cut = t.front ? h * (t.small ? 0.56 : 0.45) : h;
  if (!p.contrast) {
    const sky = g.createLinearGradient(0, 0, 0, cut);
    sky.addColorStop(0, '#22384e');
    sky.addColorStop(1, '#4a6d8c');
    box(g, 2, 2, w - 4, cut - (t.front ? 2 : 4), t.front ? [radius - 2, radius - 2, 0, 0] : radius - 2, sky);
  } else if (t.front) {
    g.beginPath();
    g.moveTo(0, cut);
    g.lineTo(w, cut);
    stroke(g, 2, line(p));
  }
  rain(g, 0, 0, w, cut, t.on, t.rain, p);
  if (t.front) {
    const { gate, open } = t.front;
    const ink = p.contrast ? line(p) : PRINT;
    if (t.small) {
      seal(g, gate, w * 0.3, h * 0.78, w * 0.2, p);
      [g.font, g.fillStyle, g.textAlign, g.textBaseline] = [`700 ${w * 0.46}px ${SERIF}`, ink, 'center', 'middle'];
      if (t.bag) sack(g, w * 0.72, h * 0.79, w * 0.2, p);
      else g.fillText(String(open), w * 0.72, h * 0.79);
    } else {
      seal(g, gate, w * 0.27, h * 0.64, w * 0.16, p);
      words(g, String(open), { cx: w * 0.67, top: h * 0.49, width: w * 0.5, height: h * 0.36, size: h * 0.32, colour: ink, font: SERIF, weight: 700 }, p);
      // A gate lifted by as many notches as it opens.
      const u = (w * 0.72) / 5;
      for (let i = 0; i < 5; i++) {
        g.beginPath();
        g.roundRect(w * 0.14 + i * u, h * 0.87, u - 3, h * 0.055, 2);
        g.fillStyle = i < open ? (p.contrast ? line(p) : darker(TINT[gate], 0.25)) : 'transparent';
        g.fill();
        stroke(g, 1, p.contrast ? line(p) : 'rgba(42, 32, 24, 0.5)');
      }
    }
  }
  if (t.lit) outline(g, w, h, { radius, state: 'chosen', colour: '#ffd98a' }, p);
  if (t.selected) outline(g, w, h, { radius, state: 'chosen' }, p);
  else if (t.open) outline(g, w, h, { radius, state: 'legal' }, p);
}

function sack(g: G, x: number, y: number, r: number, p: Paint): void {
  g.beginPath();
  g.moveTo(x - r * 0.5, y - r * 0.8);
  g.quadraticCurveTo(x - r * 1.3, y + r * 0.2, x - r * 0.9, y + r * 0.9);
  g.quadraticCurveTo(x, y + r * 1.15, x + r * 0.9, y + r * 0.9);
  g.quadraticCurveTo(x + r * 1.3, y + r * 0.2, x + r * 0.5, y - r * 0.8);
  g.lineTo(x + r * 0.7, y - r * 1.15);
  g.lineTo(x - r * 0.7, y - r * 1.15);
  g.closePath();
  g.fillStyle = p.contrast ? ground(p) : '#c9a877';
  g.fill();
  stroke(g, Math.max(1.2, r * 0.12), p.contrast ? line(p) : '#5f472a');
  g.beginPath();
  g.moveTo(x - r * 0.55, y - r * 0.8);
  g.lineTo(x + r * 0.55, y - r * 0.8);
  stroke(g, Math.max(1.2, r * 0.16), p.contrast ? line(p) : '#5f472a');
}

function lantern(g: G, x: number, y: number, r: number, lit: boolean, p: Paint): void {
  if (lit && !p.contrast) {
    const glow = g.createRadialGradient(x, y, 0, x, y, r * 2);
    glow.addColorStop(0, 'rgba(255, 214, 130, 0.55)');
    glow.addColorStop(1, 'rgba(255, 214, 130, 0)');
    g.fillStyle = glow;
    g.fillRect(x - r * 2, y - r * 2, r * 4, r * 4);
  }
  const metal = p.contrast ? line(p) : '#2d2a28';
  box(g, x - r * 0.55, y - r * 0.6, r * 1.1, r * 1.3, r * 0.2, p.contrast ? ground(p) : lit ? '#ffd982' : '#5a564e');
  stroke(g, r * 0.14, metal);
  g.beginPath();
  g.moveTo(x - r * 0.7, y - r * 0.6);
  g.lineTo(x + r * 0.7, y - r * 0.6);
  g.moveTo(x - r * 0.7, y + r * 0.75);
  g.lineTo(x + r * 0.7, y + r * 0.75);
  g.moveTo(x - r * 0.35, y - r * 0.65);
  g.arc(x, y - r * 0.7, r * 0.35, Math.PI, 0);
  stroke(g, r * 0.18, metal);
}

function panel(g: G, w: number, h: number, p: Paint, k = 0.36): void {
  box(g, 0, 0, w, h, 12, p.contrast ? ground(p) : `rgba(8, 20, 24, ${k})`);
  stroke(g, 1.5, p.contrast ? line(p) : 'rgba(220, 240, 235, 0.18)');
}

/** A stone wall as high as the bank, open at the top, with a mark for every drop it holds. */
function pond(g: G, t: Extract<Thing, { kind: 'pond' }>, p: Paint): void {
  const { w, h, unit } = t;
  const top = h - 4 - t.bank * unit;
  box(g, 4, top, w - 8, h - top - 4, 4, p.contrast ? ground(p) : 'rgba(6, 18, 26, 0.72)');
  g.beginPath();
  g.moveTo(2, top);
  g.lineTo(2, h - 2);
  g.lineTo(w - 2, h - 2);
  g.lineTo(w - 2, top);
  if (p.contrast) stroke(g, 4, line(p));
  else {
    stroke(g, 8, '#5d5a52');
    g.save();
    g.setLineDash([9, 5]);
    stroke(g, 5, '#98927f');
    g.restore();
  }
  // The brim, and what is over it.
  g.beginPath();
  g.moveTo(-3, top);
  g.lineTo(9, top);
  g.moveTo(w - 9, top);
  g.lineTo(w + 3, top);
  stroke(g, 3.5, p.contrast ? line(p) : t.flooded ? '#ff8f6b' : '#e8dfc6');
  if (t.leaks) for (const [x, y] of [[w * 0.4, 5], [w * 0.55, 7]]) drop(g, x, h + y - 2, 3, p.contrast ? line(p) : '#9fd6ff');
}

function mill(g: G, t: Extract<Thing, { kind: 'mill' }>, p: Paint): void {
  const { w, h } = t;
  const small = h < 100;
  panel(g, w, h, p, 0.4);
  if (!p.contrast) {
    // A gable of the mill's own colour along the top, and planks below it.
    g.save();
    g.beginPath();
    g.roundRect(1, 1, w - 2, h - 2, 11);
    g.clip();
    g.fillStyle = `${darker(TINT[t.mill], 0.62)}`;
    g.globalAlpha = 0.75;
    g.fillRect(0, 0, w, h);
    g.globalAlpha = 0.16;
    g.beginPath();
    for (let y = 14; y < h; y += 14) g.moveTo(0, y), g.lineTo(w, y);
    stroke(g, 1.5, '#000000');
    g.globalAlpha = 1;
    g.fillStyle = TINT[t.mill];
    g.fillRect(0, 0, w, small ? 3 : 5);
    g.restore();
  }
  seal(g, t.mill, small ? 48 : 24, small ? 17 : 28, small ? 11 : 16, p);
  if (t.jammed) {
    // Rust on the gate.
    g.beginPath();
    g.moveTo(-1, h * 0.35);
    g.lineTo(-1, h * 0.75);
    g.save();
    g.setLineDash([5, 4]);
    stroke(g, 5, p.contrast ? line(p) : '#d27a45');
    g.restore();
  }
  if (t.selected) outline(g, w, h, { radius: 12, state: 'chosen' }, p);
  else if (t.ready) outline(g, w, h, { radius: 12, state: 'legal' }, p);
}

function wheel(g: G, t: Extract<Thing, { kind: 'wheel' }>, p: Paint): void {
  const r = t.w / 2;
  const wood = p.contrast ? line(p) : t.busy ? '#f0cf94' : '#b98f5a';
  g.save();
  g.translate(r, r);
  g.beginPath();
  g.arc(0, 0, r * 0.72, 0, Math.PI * 2);
  stroke(g, r * 0.14, wood);
  g.beginPath();
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    g.moveTo(0, 0);
    g.lineTo(Math.cos(a) * r * 0.95, Math.sin(a) * r * 0.95);
  }
  stroke(g, r * 0.1, wood);
  for (let i = 0; i < 8; i++) {
    g.save();
    g.rotate((i * Math.PI) / 4);
    g.beginPath();
    g.moveTo(r * 0.92, -r * 0.2);
    g.lineTo(r * 0.92, r * 0.2);
    stroke(g, r * 0.16, wood);
    g.restore();
  }
  g.beginPath();
  g.arc(0, 0, r * 0.16, 0, Math.PI * 2);
  g.fillStyle = p.contrast ? ground(p) : '#3a2a1a';
  g.fill();
  g.restore();
}

export const art: TableArt<MillScene> = {
  card: (t) => t.kind === 'card' ? (t.small ? '' : 'hand') : null,
  reverse: (t) => t.kind === 'card' ? { ...t, side: 'back', front: null } : t,
  surface: { material: 'linen', tint: '#24434a' },

  board(g, s, p) {
    if (p.contrast) return;
    const { hill, width: w, height: h } = s;
    // The hill falls away under the ponds, a step at each wall, and runs off both sides of the table.
    g.save();
    if (!s.narrow) {
      for (const [k, colour] of [[16, 'rgba(76, 116, 72, 0.4)'], [30, 'rgba(48, 82, 58, 0.55)']] as const) {
        g.beginPath();
        g.moveTo(0, hill[0].y - 40 + k);
        for (const { x, y, w: pw } of hill) {
          g.lineTo(x - 14, y - 30 + k);
          g.quadraticCurveTo(x - 4, y + k - 10, x + pw * 0.5, y + k - 10);
          g.lineTo(x + pw * 1.6, y + k - 8);
        }
        g.lineTo(w, hill.at(-1)!.y + k);
        g.lineTo(w, h * 0.77);
        g.quadraticCurveTo(w * 0.5, h * 0.71 + k * 0.4, 0, h * 0.77);
        g.closePath();
        // It fades out before the edges, where the table goes on without it.
        const fade = g.createLinearGradient(0, 0, w, 0);
        for (const [at, c] of [[0, 'rgba(48, 82, 58, 0)'], [0.08, colour], [0.92, colour], [1, 'rgba(48, 82, 58, 0)']] as const) fade.addColorStop(at, c);
        g.fillStyle = fade;
        g.fill();
      }
    }
    // Rain on the wind.
    g.beginPath();
    for (let i = 0; i < 90; i++) {
      const [x, y] = [(i * 137.5) % w, (i * 71.3) % (h * 0.72)];
      g.moveTo(x, y);
      g.lineTo(x - 5, y + 16);
    }
    stroke(g, 1, 'rgba(200, 228, 240, 0.1)');
    g.restore();
  },
  boardKey: (s) => `${s.width}:${s.hill.length}:${s.hill[0].y}`,

  piece(g, t, p) {
    const { w, h } = t;
    if (t.kind === 'card') card(g, t, p);
    else if (t.kind === 'pond') pond(g, t, p);
    else if (t.kind === 'water') {
      const water = p.contrast ? (p.dark ? '#9cc8ff' : '#0b3d91') : WATER;
      box(g, 0, 0, w, h - 1, t.top ? [4, 4, 1, 1] : 1, water);
      if (!p.contrast) {
        g.fillStyle = 'rgba(255, 255, 255, 0.14)';
        g.fillRect(w * 0.08, h * 0.3, w * 0.5, Math.max(1, h * 0.12));
        if (t.top) {
          g.fillStyle = lighter(WATER, 0.55);
          g.fillRect(2, 0, w - 4, Math.max(1.5, h * 0.16));
        }
      }
    } else if (t.kind === 'mill') mill(g, t, p);
    else if (t.kind === 'wheel') wheel(g, t, p);
    else if (t.kind === 'shaft') {
      g.beginPath();
      g.moveTo(0, 0);
      g.lineTo(w > 8 ? w : 0, h > 8 ? h : 0);
      stroke(g, 7, p.contrast ? line(p) : '#3a2a1a');
      if (!p.contrast) stroke(g, 3, '#b98f5a');
    } else if (t.kind === 'bags' || t.kind === 'lanterns') {
      panel(g, w, h, p);
      const small = h < 80;
      if (t.kind === 'bags') {
        if (small) for (let i = 0; i < 3; i++) sack(g, 24 + i * 24, h / 2 + 2, 14, p);
        else for (const [x, y] of [[0.24, 0.72], [0.5, 0.75], [0.36, 0.42]]) sack(g, w * x, h * y, 20, p);
      } else lantern(g, small ? 34 : w * 0.34, small ? h / 2 + 3 : h * 0.6, small ? 17 : 32, t.count > 0, p);
      if (t.selected) outline(g, w, h, { radius: 12, state: 'chosen' }, p);
      else if (t.open) outline(g, w, h, { radius: 12, state: 'legal' }, p);
    } else if (t.kind === 'seat') {
      panel(g, w, h, p, 0.3);
      if (t.active) outline(g, w, h, { radius: 12, state: 'legal' }, p);
      if (t.wind) {
        const u = h < 80 ? 0.42 : 1;
        g.save();
        g.translate(h < 80 ? 18 : 48, h < 80 ? 44 : 58);
        g.scale(u, u);
        g.beginPath();
        for (const [y, l] of [[-14, 26], [0, 34], [14, 20]]) {
          g.moveTo(-28, y);
          g.lineTo(l - 14, y);
          g.arc(l - 14, y - 7, 7, Math.PI / 2, -Math.PI * 0.9, true);
        }
        stroke(g, 5, p.contrast ? line(p) : '#cfe6ea');
        g.restore();
      }
    }
  },

  look: (t) => JSON.stringify([t.kind, t.w, t.h, t.selected, Object.entries(t).filter(([k]) => ['on', 'rain', 'front', 'small', 'lit', 'open', 'bag', 'mill', 'bank', 'unit', 'leaks', 'flooded', 'top', 'busy', 'ready', 'jammed', 'count', 'active', 'wind'].includes(k))]),
  height: (t) => (t.kind === 'card' ? 1 : t.kind === 'wheel' ? 1 : 0),
  cut: (t) => t.kind === 'wheel',

  moments(next, prev, fx) {
    if (!next.ended || next.ended.round === prev.ended?.round) return;
    for (const i of next.ended.filled) {
      fx.burst(`mill:${i}`, { colour: TINT[i], count: 16 });
      fx.rise(`wheel:${i}`, '✓', { colour: TINT[i], size: next.narrow ? 24 : 38 });
    }
    next.ended.spills.forEach((n, i) => n && next.items.some((t) => t.id === `pond:${i}`) && fx.rise(`pond:${i}`, `−${n}`, { colour: '#ffb199', size: next.narrow ? 22 : 34 }));
  },
};
