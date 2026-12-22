// Salvage's look, painted with ordinary 2D canvas calls: an old sea chart, wrecks inked on it, and brass coins. Paint each thing once, from (0, 0)
// to (w, h): the Kit draws it on the GPU stage and on the Compatibility renderer, sails it about, turns it over and casts its shadow.
import { cardStock, darker, lighter, outline, type G, type Paint, type TableArt } from '@boardgamecommons/presentation';
import type { SeaScene } from './model.ts';

const INK = '#4a3420';
/** Each crew has a colour and the shape beside its name, so no crew depends on colour alone. */
export const CREWS = ['#a5322b', '#1f5f86', '#3c6e35', '#75407f'];

function mark(g: G, crew: number, cx: number, cy: number, r: number): void {
  g.beginPath();
  if (crew === 0) g.arc(cx, cy, r, 0, Math.PI * 2);
  else if (crew === 1) g.rect(cx - r * 0.88, cy - r * 0.88, r * 1.76, r * 1.76);
  else if (crew === 2) g.moveTo(cx, cy - r * 1.1), g.lineTo(cx + r * 1.1, cy + r * 0.85), g.lineTo(cx - r * 1.1, cy + r * 0.85), g.closePath();
  else g.moveTo(cx, cy - r * 1.2), g.lineTo(cx + r * 1.2, cy), g.lineTo(cx, cy + r * 1.2), g.lineTo(cx - r * 1.2, cy), g.closePath();
}

/** The ships that went down, one for each wreck, as SVG paths on a square of 100: change them, or add your own. */
const SHIPS = [
  { wood: ['#a9774a', '#5f3d24'], cloth: '#faf0d6', rig: 'M34 50L30 8M20 20L44 17M62 50L65 22L78 12', sail: 'M21 20Q19 32 24 40L29 33L33 42Q37 30 43 18Z', side: 'M8 46Q30 56 62 50L90 38Q88 62 70 72L27 73Q12 66 8 46Z', hole: 'M70 58Q74 50 82 53Q80 62 72 62Z' },
  { wood: ['#8d4a3c', '#4b2a26'], cloth: '#e8b23c', rig: 'M56 42L55 25L78 20L80 36M61 36V29H66V35M70 34V27H75V33M35 14L49 11', sail: 'M37 44L33 7L49 4L53 43Z', side: 'M4 40L46 46L40 56L47 64L38 74L16 73Q7 60 4 40ZM54 47L95 28L92 58Q88 70 78 72L56 76L62 65L54 57Z', hole: 'M14 54a5 5 0 1 0 10 0a5 5 0 1 0-10 0M76 53a5 5 0 1 0 10 0a5 5 0 1 0-10 0' },
  { wood: ['#b98a3e', '#6b4720'], cloth: '#c8452e', rig: 'M50 50V3M26 11L74 6', sail: 'M28 11L38 10Q36 26 40 38L30 40Q24 26 28 11ZM50 8.5L62 7Q66 24 62 38L51 38Q54 24 50 8.5Z', side: 'M5 24Q-1 8 12 6Q20 7 18 14L11 14Q15 42 30 51L74 48Q88 40 88 14L82 15Q82 6 90 6Q101 8 96 26Q94 60 72 71L30 73Q8 62 5 24Z', hole: 'M15 56a5 5 0 1 0 10 0a5 5 0 1 0-10 0M75 54a5 5 0 1 0 10 0a5 5 0 1 0-10 0' },
  { wood: ['#6d8a86', '#2f4a4c'], cloth: '#9db5ae', rig: 'M52 17V4H61M46 17V9M96 34V64M20 40L10 30', sail: 'M36 42L42 18L60 16L68 40Z', side: 'M3 56Q8 40 34 40L76 36Q92 38 97 49Q92 66 74 71L34 75Q9 72 3 56Z', hole: 'M13 55a4 4 0 1 0 8 0a4 4 0 1 0-8 0M75 52a4 4 0 1 0 8 0a4 4 0 1 0-8 0' },
  { wood: ['#9c5a34', '#54301f'], cloth: '#efc88f', rig: 'M36 50L32 3M73 48L75 10M22 20L48 19M17 29L54 28M68 24L86 23M66 32L90 31', sail: 'M32 7Q56 16 56 39L13 41Q15 20 32 7ZM75 13Q91 20 92 39L64 41Q63 24 75 13Z', side: 'M4 32L20 51L76 49L97 27Q97 62 79 73L24 75Q8 62 4 32Z', hole: 'M16 58L26 56L24 65L18 66Z' },
];

/** One of them in ink and wash, listing on the sea bed. */
function hull(g: G, w: number, n: number, p: Paint): void {
  const ship = SHIPS[n % SHIPS.length];
  const [ink, paper] = !p.contrast ? [INK, ''] : p.dark ? ['#ffffff', '#000000'] : ['#000000', '#ffffff'];
  g.save();
  g.scale(w / 100, w / 100);
  g.translate(50, 50);
  g.rotate(n % 2 ? -0.06 : 0.07);
  g.translate(-50, -50);
  [g.strokeStyle, g.lineWidth, g.lineJoin, g.lineCap] = [ink, 1.1, 'round', 'round'];
  const [rig, sail, side, hole] = [ship.rig, ship.sail, ship.side, ship.hole].map((d) => new Path2D(d));
  g.fillStyle = paper || ship.cloth;
  g.fill(sail);
  g.stroke(sail);
  g.stroke(rig);
  const wash = g.createLinearGradient(0, 40, 20, 76);
  ship.wood.forEach((colour, i) => wash.addColorStop(i, colour));
  g.fillStyle = paper || wash;
  g.fill(side);
  g.save();
  g.clip(side);
  g.globalAlpha = 0.45;
  g.stroke(new Path2D('M0 57Q45 62 100 49M0 62Q45 67 100 54M0 67Q45 72 100 59'));
  g.restore();
  g.stroke(side);
  g.fillStyle = p.contrast ? ink : '#2c1a0d';
  g.fill(hole);
  g.restore();
}

function coins(g: G, w: number, n: number, p: Paint): void {
  const [c, r] = [w / 2, w * 0.42];
  const brass = g.createLinearGradient(0, 0, w, w);
  for (const [at, colour] of [[0, '#ffe9a6'], [0.45, '#d9a53a'], [1, '#8c5f16']] as const) brass.addColorStop(at, colour);
  // A taller stack for a richer haul.
  for (let i = Math.min(5, n); i >= 0; i--) {
    g.beginPath();
    g.arc(c, c + i * w * 0.045, r, 0, Math.PI * 2);
    g.fillStyle = p.contrast ? (i ? '#000000' : '#ffffff') : i ? (i % 2 ? '#7d5313' : '#b98528') : brass;
    g.fill();
    [g.lineWidth, g.strokeStyle] = [w * 0.018, p.contrast ? '#000000' : 'rgba(70, 42, 8, 0.7)'];
    g.stroke();
  }
  if (!p.contrast) {
    g.beginPath();
    g.arc(c, c, r * 0.8, 0, Math.PI * 2);
    [g.lineWidth, g.strokeStyle] = [w * 0.024, 'rgba(120, 78, 18, 0.65)'];
    g.stroke();
  }
  [g.fillStyle, g.textAlign, g.textBaseline, g.font] = [p.contrast ? '#000000' : '#3a2408', 'center', 'middle', `700 ${r * 1.12}px Georgia, serif`];
  g.fillText(String(n), c, c + r * 0.06);
}

export const art: TableArt<SeaScene> = {
  surface: { material: 'paper', tint: '#d9c79c' },

  board(g, s, p) {
    if (p.contrast) return;
    // Depth washes, rhumb lines and a compass rose.
    const [w, h] = [s.width, s.height];
    for (const [x, y, r, alpha] of [[0.2, 0.5, 0.42, 0.34], [0.72, 0.42, 0.46, 0.3], [0.5, 0.72, 0.36, 0.2]]) {
      const pool = g.createRadialGradient(w * x, h * y, 0, w * x, h * y, Math.max(w, h) * r);
      pool.addColorStop(0, `rgba(58, 128, 138, ${alpha})`);
      pool.addColorStop(1, 'rgba(58, 128, 138, 0)');
      g.fillStyle = pool;
      g.fillRect(-200, -200, w + 400, h + 400);
    }
    const [cx, cy, r] = w > h ? [w - 104, h - 96, 62] : [w - 60, h * 0.215, 0];
    [g.strokeStyle, g.lineWidth] = ['rgba(74, 52, 32, 0.16)', 1];
    for (let i = 0; i < 32; i++) {
      const a = (i * Math.PI) / 16;
      g.beginPath();
      g.moveTo(cx, cy);
      g.lineTo(cx + Math.cos(a) * 1600, cy + Math.sin(a) * 1600);
      g.stroke();
    }
    if (!r) return;
    g.save();
    g.translate(cx, cy);
    [g.strokeStyle, g.lineWidth] = [INK, 1.4];
    for (const k of [1, 0.9]) g.beginPath(), g.arc(0, 0, r * k, 0, Math.PI * 2), g.stroke();
    for (const [step, long] of [[1, 0.55], [2, 0.86]])
      for (let i = step === 1 ? 1 : 0; i < 8; i += 2) {
        g.save();
        g.rotate((i * Math.PI) / 4);
        for (const half of [-1, 1]) {
          g.beginPath();
          g.moveTo(0, -r * long);
          g.lineTo(half * r * 0.15, -r * 0.15);
          g.lineTo(0, 0);
          g.closePath();
          g.fillStyle = half < 0 ? INK : '#f3e7c8';
          g.fill();
          g.stroke();
        }
        g.restore();
      }
    [g.fillStyle, g.font, g.textAlign] = [INK, `700 ${r * 0.32}px Georgia, serif`, 'center'];
    g.fillText('N', 0, -r * 1.12);
    g.restore();
  },
  boardKey: (s) => String(s.width),

  piece(g, t, p) {
    const ink = p.contrast ? (p.dark ? '#ffffff' : '#000000') : INK;
    if (t.kind === 'wreck') {
      g.beginPath();
      g.roundRect(0, 0, t.w, t.h, 16);
      g.fillStyle = p.contrast ? (p.dark ? '#000000' : '#ffffff') : 'rgba(44, 104, 116, 0.2)';
      g.fill();
      [g.lineWidth, g.strokeStyle] = [p.contrast ? 2 : 1.2, p.contrast ? ink : 'rgba(74, 52, 32, 0.45)'];
      g.setLineDash(p.contrast ? [] : [2, 5]);
      g.stroke();
      g.setLineDash([]);
      g.save();
      g.translate(t.w * 0.04, t.h * 0.02);
      hull(g, t.w * 0.92, t.hull, p);
      g.restore();
      if (t.selected || t.moveIndex !== undefined) outline(g, t.w, t.h, { radius: 16, state: t.selected ? 'chosen' : 'legal', colour: t.selected ? '#c8452e' : '#6b4a22' }, p);
    } else if (t.kind === 'coins') coins(g, t.w, t.coins, p);
    else if (t.kind === 'crew') {
      cardStock(g, t.w, t.h, { radius: 10, colour: '#f1e4c3' }, p);
      g.beginPath();
      g.roundRect(0, 0, 7, t.h, [10, 0, 0, 10]);
      g.fillStyle = CREWS[t.crew];
      g.fill();
      if (t.active) outline(g, t.w, t.h, { radius: 10, state: 'chosen', colour: '#c8452e' }, p);
    } else {
      const colour = CREWS[t.crew];
      cardStock(g, t.w, t.h, {}, p);
      const m = t.w * 0.07;
      g.beginPath();
      g.roundRect(m, m, t.w - m * 2, t.h - m * 2, t.w * 0.05);
      if (p.contrast) g.fillStyle = t.value === null ? '#000000' : '#ffffff';
      else {
        const dye = g.createLinearGradient(0, 0, t.w, t.h);
        dye.addColorStop(0, lighter(colour, 0.12));
        dye.addColorStop(1, darker(colour, 0.3));
        g.fillStyle = dye;
      }
      g.fill();
      if (t.value === null) {
        g.save();
        g.clip();
        [g.strokeStyle, g.lineWidth] = [p.contrast ? '#ffffff' : 'rgba(255, 244, 214, 0.4)', t.w * 0.02];
        // Waves on the back.
        for (let y = 0; y < 12; y++) {
          g.beginPath();
          for (let x = 0; x <= 24; x++) g.lineTo((x / 24) * t.w, t.h * 0.05 + y * t.h * 0.085 + Math.sin(x * 0.9 + y * 1.6) * t.h * 0.016);
          g.stroke();
        }
        g.restore();
        mark(g, t.crew, t.w / 2, t.h / 2, t.w * 0.17);
        g.fillStyle = p.contrast ? '#ffffff' : '#fff4d6';
        g.fill();
      } else {
        const pale = p.contrast ? '#000000' : '#fff4d6';
        [g.fillStyle, g.textAlign, g.textBaseline, g.font] = [pale, 'center', 'middle', `700 ${t.w * 0.66}px Georgia, serif`];
        g.fillText(String(t.value), t.w / 2, t.h * 0.46);
        mark(g, t.crew, t.w / 2, t.h * 0.81, t.w * 0.075);
        g.fill();
      }
      if (t.tied) {
        // Matched, so neither counts: dulled, and its number struck through.
        if (!p.contrast) {
          g.beginPath();
          g.roundRect(0, 0, t.w, t.h, t.w * 0.09);
          g.fillStyle = 'rgba(40, 34, 28, 0.5)';
          g.fill();
        }
        g.beginPath();
        g.moveTo(t.w * 0.14, t.h * 0.47);
        g.lineTo(t.w * 0.86, t.h * 0.47);
        [g.strokeStyle, g.lineWidth] = [p.contrast ? '#000000' : '#fff4d6', t.w * 0.07];
        g.stroke();
      }
      if (t.selected || t.won) outline(g, t.w, t.h, { radius: t.w * 0.09, state: 'chosen', colour: '#ffcf5c' }, p);
      else if (t.select !== undefined) outline(g, t.w, t.h, { radius: t.w * 0.09, state: 'legal', colour: '#6b4a22' }, p);
    }
  },
  look: (t) => JSON.stringify([t.kind, t.w, t.h, t.selected, t.moveIndex !== undefined, t.select !== undefined, 'crew' in t && t.crew, 'value' in t && t.value, 'won' in t && t.won, 'tied' in t && t.tied, 'hull' in t && t.hull, 'coins' in t && t.coins, 'active' in t && t.active]),
  height: (t) => ({ card: 1, coins: 3, wreck: 0, crew: 1 })[t.kind],
  cut: (t) => t.kind === 'coins',

  moments(next, prev, fx) {
    if (next.round <= prev.round) return;
    for (const { wreck, coins } of next.hauls) {
      fx.rise(wreck, `+${coins}`, { size: 44 });
      fx.burst(wreck, { colour: '#ffd873', count: 12 + coins * 4, reach: 110 });
    }
  },
};
