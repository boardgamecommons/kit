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

/** A broken hull in ink and wash, lying on the sea bed. Every other one lists the other way. */
function hull(g: G, w: number, n: number, p: Paint): void {
  g.save();
  if (n % 2) g.translate(w, 0), g.scale(-1, 1);
  const ink = p.contrast ? (p.dark ? '#ffffff' : '#000000') : INK;
  [g.strokeStyle, g.lineWidth, g.lineJoin, g.lineCap] = [ink, w * 0.011, 'round', 'round'];
  g.rotate(0.07);
  // Masts, one snapped.
  g.beginPath();
  g.moveTo(w * 0.34, w * 0.5);
  g.lineTo(w * 0.3, w * 0.08);
  g.moveTo(w * 0.2, w * 0.2);
  g.lineTo(w * 0.44, w * 0.17);
  g.moveTo(w * 0.62, w * 0.5);
  g.lineTo(w * 0.65, w * 0.22);
  g.lineTo(w * 0.78, w * 0.12);
  g.stroke();
  // A rag of sail.
  g.beginPath();
  g.moveTo(w * 0.21, w * 0.2);
  g.quadraticCurveTo(w * 0.19, w * 0.32, w * 0.24, w * 0.4);
  g.lineTo(w * 0.29, w * 0.33);
  g.lineTo(w * 0.33, w * 0.42);
  g.quadraticCurveTo(w * 0.37, w * 0.3, w * 0.43, w * 0.18);
  g.closePath();
  g.fillStyle = p.contrast ? (p.dark ? '#000000' : '#ffffff') : 'rgba(250, 240, 214, 0.85)';
  g.fill();
  g.stroke();
  const side = () => {
    g.beginPath();
    g.moveTo(w * 0.08, w * 0.46);
    g.quadraticCurveTo(w * 0.3, w * 0.56, w * 0.62, w * 0.5);
    g.lineTo(w * 0.9, w * 0.38);
    g.quadraticCurveTo(w * 0.88, w * 0.62, w * 0.7, w * 0.72);
    g.lineTo(w * 0.27, w * 0.73);
    g.quadraticCurveTo(w * 0.12, w * 0.66, w * 0.08, w * 0.46);
    g.closePath();
  };
  side();
  if (p.contrast) g.fillStyle = p.dark ? '#000000' : '#ffffff';
  else {
    const wash = g.createLinearGradient(0, w * 0.4, w * 0.2, w * 0.76);
    wash.addColorStop(0, '#a9774a');
    wash.addColorStop(1, '#5f3d24');
    g.fillStyle = wash;
  }
  g.fill();
  g.save();
  g.clip();
  g.globalAlpha = 0.55;
  for (const y of [0.57, 0.62, 0.67]) {
    g.beginPath();
    g.moveTo(0, w * y);
    g.quadraticCurveTo(w * 0.45, w * (y + 0.05), w, w * (y - 0.08));
    g.stroke();
  }
  g.restore();
  side();
  g.stroke();
  // The hole it sank by.
  g.beginPath();
  g.ellipse(w * 0.74, w * 0.56, w * 0.06, w * 0.045, -0.3, 0, Math.PI * 2);
  g.fillStyle = p.contrast ? ink : '#2c1a0d';
  g.fill();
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
  look: (t) => JSON.stringify([t.kind, t.w, t.h, t.selected, t.moveIndex !== undefined, t.select !== undefined, 'crew' in t && t.crew, 'value' in t && t.value, 'won' in t && t.won, 'tied' in t && t.tied, 'hull' in t && t.hull % 2, 'coins' in t && t.coins, 'active' in t && t.active]),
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
