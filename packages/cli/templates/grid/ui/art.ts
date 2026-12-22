// Crosslight's look, painted with ordinary 2D canvas calls. Paint each thing once, from (0, 0) to (w, h): the Kit draws it on the GPU stage and on
// the Compatibility renderer, slides and turns it, lifts it, and casts its shadow. Change anything here and see it at once in `bgc dev`.
import { darker, frame, lighter, outline, socket, type G, type Paint, type TableArt } from '@boardgamecommons/presentation';
import { PILLARS, SIZE } from '../src/index.ts';
import type { HarbourScene } from './model.ts';

/** Each side has a colour, a lamp shape and a beam pattern, so neither depends on colour alone. */
export const SIDES = [{ glass: '#f2a93b', beam: '255, 196, 92' }, { glass: '#37b5c4', beam: '110, 226, 240' }];
const NIGHT = '#141b26';
const STONE = '#3a4657';

/** Marks a lamp's own shape, for the lamp itself and the counters on a plate. */
function shape(g: G, owner: number, cx: number, cy: number, r: number): void {
  g.beginPath();
  if (owner) g.roundRect(cx - r * 0.9, cy - r * 0.9, r * 1.8, r * 1.8, r * 0.3);
  else g.arc(cx, cy, r, 0, Math.PI * 2);
}

/** A brass lantern from above, its shutter open towards the top. The Kit turns it to its facing. */
function lamp(g: G, w: number, owner: number, gone: boolean, p: Paint): void {
  const [c, r] = [w / 2, w * 0.3];
  const { glass } = SIDES[owner];
  // The shutter it shines from.
  g.beginPath();
  g.moveTo(c - r * 0.62, c - r * 0.6);
  g.lineTo(c - r * 0.9, c - r * 1.42);
  g.lineTo(c + r * 0.9, c - r * 1.42);
  g.lineTo(c + r * 0.62, c - r * 0.6);
  g.closePath();
  const brass = g.createLinearGradient(c - r, 0, c + r, 0);
  for (const [at, colour] of [[0, '#7a5a26'], [0.35, '#e8c67a'], [0.6, '#c99d4a'], [1, '#6b4d1f']] as const) brass.addColorStop(at, colour);
  g.fillStyle = p.contrast ? (p.dark ? '#ffffff' : '#000000') : brass;
  g.fill();
  if (!p.contrast) {
    [g.strokeStyle, g.lineWidth, g.lineCap] = ['#fff6d8', w * 0.045, 'round'];
    g.beginPath();
    g.moveTo(c - r * 0.74, c - r * 1.36);
    g.lineTo(c + r * 0.74, c - r * 1.36);
    g.stroke();
  }
  // Its body: a brass ring round coloured glass. The light in it is even, so it looks right whichever way it turns.
  shape(g, owner, c, c, r);
  g.fillStyle = p.contrast ? (p.dark ? '#ffffff' : '#000000') : brass;
  g.fill();
  shape(g, owner, c, c, r * 0.78);
  if (p.contrast) g.fillStyle = p.dark ? '#000000' : '#ffffff';
  else {
    const glow = g.createRadialGradient(c, c, 0, c, c, r * 0.9);
    glow.addColorStop(0, '#fffbe9');
    glow.addColorStop(0.3, lighter(glass, 0.45));
    glow.addColorStop(0.75, glass);
    glow.addColorStop(1, darker(glass, 0.4));
    g.fillStyle = glow;
  }
  g.fill();
  shape(g, owner, c, c, r * 0.4);
  [g.lineWidth, g.strokeStyle] = [w * 0.035, p.contrast ? (p.dark ? '#ffffff' : '#000000') : 'rgba(40, 24, 6, 0.75)'];
  g.stroke();
  if (!gone) return;
  // Going out: struck through.
  g.save();
  g.lineCap = 'round';
  for (const [width, colour] of [[0.15, p.contrast ? '#000000' : '#1c0b06'], [0.08, p.contrast ? '#ffffff' : '#ff8a66']] as const) {
    g.beginPath();
    for (const k of [-1, 1]) g.moveTo(c - r * 0.95, c - r * 0.95 * k), g.lineTo(c + r * 0.95, c + r * 0.95 * k);
    [g.lineWidth, g.strokeStyle] = [w * width, colour];
    g.stroke();
  }
  g.restore();
}

export const art: TableArt<HarbourScene> = {
  surface: { material: 'slate', tint: NIGHT },

  board(g, s, p) {
    const { x, y, size } = s.board;
    const span = size * SIZE;
    const rail = size * 0.24;
    g.fillStyle = p.contrast ? (p.dark ? '#000000' : '#ffffff') : p.material('slate', '#222c3a');
    g.fillRect(x - 2, y - 2, span + 4, span + 4);
    for (let r = 0; r < SIZE; r++)
      for (let q = 0; q < SIZE; q++) {
        const m = size * 0.035;
        socket(g, (g) => g.roundRect(x + q * size + m, y + r * size + m, size - m * 2, size - m * 2, size * 0.08), { colour: p.contrast ? (p.dark ? '#000000' : '#ffffff') : (p.material('stone', (q + r) % 2 ? STONE : darker(STONE, 0.14)) as string), depth: 1.5 }, p);
      }
    frame(g, x - rail, y - rail, span + rail * 2, span + rail * 2, { width: rail, radius: rail, tint: '#4b3524' }, p);
    // Pillars stand up from the board, so they throw a shadow and show their tops.
    for (const at of PILLARS) {
      const [q, r] = at.split(',').map(Number);
      const [cx, cy, w] = [x + (q + 0.5) * size, y + (r + 0.5) * size, size * 0.38];
      g.save();
      if (!p.contrast) [g.shadowColor, g.shadowBlur, g.shadowOffsetX, g.shadowOffsetY] = ['rgba(0, 0, 0, 0.7)', size * 0.16 * p.scale, size * 0.05 * p.scale, size * 0.12 * p.scale];
      g.beginPath();
      g.roundRect(cx - w, cy - w, w * 2, w * 2, w * 0.24);
      g.fillStyle = p.contrast ? (p.dark ? '#ffffff' : '#000000') : p.material('stone', '#6d7785');
      g.fill();
      g.restore();
      if (p.contrast) continue;
      const lit = g.createLinearGradient(cx - w, cy - w, cx + w, cy + w);
      lit.addColorStop(0, 'rgba(230, 240, 255, 0.5)');
      lit.addColorStop(0.5, 'rgba(230, 240, 255, 0.06)');
      lit.addColorStop(1, 'rgba(0, 0, 0, 0.45)');
      for (const k of [1, 0.68]) {
        g.beginPath();
        g.roundRect(cx - w * k, cy - w * k, w * 2 * k, w * 2 * k, w * 0.24 * k);
        g.fillStyle = lit;
        g.fill();
        [g.lineWidth, g.strokeStyle] = [size * 0.014, 'rgba(10, 14, 20, 0.5)'];
        g.stroke();
      }
    }
  },
  boardKey: (s) => JSON.stringify(s.board),

  piece(g, t, p) {
    if (t.kind === 'square') {
      if (t.selected || !t.open) return;
      g.beginPath();
      g.arc(t.w / 2, t.h / 2, t.w * 0.13, 0, Math.PI * 2);
      g.fillStyle = p.contrast ? (p.dark ? '#ffffff' : '#000000') : 'rgba(255, 240, 200, 0.85)';
      g.fill();
      g.beginPath();
      g.roundRect(t.w * 0.07, t.h * 0.07, t.w * 0.86, t.h * 0.86, t.w * 0.07);
      [g.lineWidth, g.strokeStyle] = [t.w * 0.022, p.contrast ? (p.dark ? '#ffffff' : '#000000') : 'rgba(255, 240, 200, 0.5)'];
      g.stroke();
    } else if (t.kind === 'beam') {
      const along = t.w > t.h;
      const [length, wide] = along ? [t.w, t.h] : [t.h, t.w];
      g.save();
      // Drawn from the lamp out: x runs along the beam.
      if (t.face === 0) g.translate(0, t.h), g.rotate(-Math.PI / 2);
      else if (t.face === 2) g.translate(t.w, 0), g.rotate(Math.PI / 2);
      else if (t.face === 3) g.translate(t.w, t.h), g.rotate(Math.PI);
      const { beam } = SIDES[t.owner];
      const ink = p.dark ? '#ffffff' : '#000000';
      if (!p.contrast) {
        const fade = g.createLinearGradient(0, 0, length, 0);
        fade.addColorStop(0, `rgba(${beam}, 0.72)`);
        fade.addColorStop(1, `rgba(${beam}, 0.26)`);
        for (const [k, alpha] of [[1, 0.3], [0.74, 0.35], [0.46, 0.5], [0.18, 0.9]]) {
          g.beginPath();
          g.moveTo(0, wide / 2 - wide * 0.3 * k);
          g.lineTo(length, wide / 2 - (wide / 2) * k);
          g.lineTo(length, wide / 2 + (wide / 2) * k);
          g.lineTo(0, wide / 2 + wide * 0.3 * k);
          [g.fillStyle, g.globalAlpha] = [fade, alpha];
          g.fill();
        }
      }
      // One side's beam has a solid heart, the other's a dashed one.
      g.globalAlpha = 1;
      if (t.owner) g.setLineDash([wide * 0.34, wide * 0.26]);
      [g.lineWidth, g.strokeStyle] = [p.contrast ? 5 : wide * 0.05, p.contrast ? ink : 'rgba(255, 252, 238, 0.9)'];
      g.beginPath();
      g.moveTo(wide * 0.6, wide / 2);
      g.lineTo(length, wide / 2);
      g.stroke();
      g.restore();
    } else if (t.kind === 'lamp') {
      lamp(g, t.w, t.owner, t.gone, p);
      if (t.selected || t.select !== undefined) outline(g, t.w, t.h, { radius: t.w * 0.16, state: t.selected ? 'chosen' : 'legal' }, p);
    } else if (t.kind === 'pips') {
      const ink = p.dark ? '#ffffff' : '#000000';
      g.beginPath();
      g.roundRect(0, 0, t.w, t.h, t.h / 2);
      g.fillStyle = p.contrast ? (p.dark ? '#000000' : '#ffffff') : 'rgba(12, 10, 10, 0.86)';
      g.fill();
      [g.lineWidth, g.strokeStyle] = [t.h * 0.08, p.contrast ? ink : '#ff8a66'];
      g.stroke();
      for (const i of [0, 1]) {
        shape(g, t.owner, t.w * (i ? 0.7 : 0.3), t.h / 2, t.h * 0.27);
        [g.fillStyle, g.lineWidth, g.strokeStyle] = [p.contrast ? ink : SIDES[t.owner].glass, t.h * 0.09, p.contrast ? ink : lighter(SIDES[t.owner].glass, 0.35)];
        if (i < t.lit) g.fill();
        g.stroke();
      }
    } else if (t.kind === 'turn') {
      const [c, r] = [t.w / 2, t.w * 0.3];
      g.save();
      g.translate(c, c);
      g.rotate((t.face * Math.PI) / 2);
      g.beginPath();
      g.arc(0, 0, r, 0, Math.PI * 2);
      g.fillStyle = p.contrast ? (t.selected ? '#ffd400' : '#ffffff') : t.selected ? '#ffcf5c' : 'rgba(20, 16, 12, 0.88)';
      g.fill();
      [g.lineWidth, g.strokeStyle] = [t.selected ? 4 : 2, p.contrast ? '#000000' : '#ffcf5c'];
      g.stroke();
      g.beginPath();
      g.moveTo(-r * 0.46, r * 0.08);
      g.lineTo(0, -r * 0.42);
      g.lineTo(r * 0.46, r * 0.08);
      g.moveTo(0, -r * 0.36);
      g.lineTo(0, r * 0.5);
      [g.lineWidth, g.lineCap, g.lineJoin, g.strokeStyle] = [r * 0.18, 'round', 'round', p.contrast || t.selected ? '#1d1712' : '#ffe9b0'];
      g.stroke();
      g.restore();
    } else if (t.kind === 'seat' || t.kind === 'oil') {
      g.beginPath();
      g.roundRect(0, 0, t.w, t.h, 12);
      g.fillStyle = p.contrast ? (p.dark ? '#000000' : '#ffffff') : 'rgba(4, 8, 14, 0.5)';
      g.fill();
      [g.lineWidth, g.strokeStyle] = [p.contrast ? 2 : 1, p.contrast ? (p.dark ? '#ffffff' : '#000000') : 'rgba(180, 200, 230, 0.18)'];
      g.stroke();
      if (t.kind === 'seat') {
        if (t.active) outline(g, t.w, t.h, { radius: 12, state: 'chosen' }, p);
        const step = Math.min(44, (t.w - 24) / 4);
        for (let i = 0; i < 4; i++) {
          g.save();
          g.translate(12 + i * step, t.h * 0.46);
          if (i < t.lamps) lamp(g, step, t.owner, false, p);
          else {
            shape(g, t.owner, step / 2, step / 2, step * 0.28);
            [g.lineWidth, g.strokeStyle] = [1.5, p.contrast ? (p.dark ? '#ffffff' : '#000000') : 'rgba(200, 215, 240, 0.4)'];
            g.stroke();
          }
          g.restore();
        }
      } else {
        // The oil that keeps the lamps lit goes down a little with every move.
        const tall = t.h > t.w;
        const [jx, jy, jw, jh] = tall ? [t.w * 0.29, t.h * 0.09, t.w * 0.42, t.h * 0.64] : [t.w * 0.12, t.h * 0.12, t.w * 0.3, t.h * 0.76];
        const jar = () => (g.beginPath(), g.roundRect(jx, jy + jh * 0.12, jw, jh * 0.88, jw * 0.2));
        const level = jh * 0.84 * (t.left / 40);
        g.save();
        jar();
        g.fillStyle = p.contrast ? (p.dark ? '#000000' : '#ffffff') : 'rgba(190, 215, 235, 0.14)';
        g.fill();
        g.clip();
        const amber = g.createLinearGradient(jx, 0, jx + jw, 0);
        for (const [at, colour] of [[0, '#8a5314'], [0.3, '#f0b548'], [1, '#9a5c16']] as const) amber.addColorStop(at, colour);
        g.fillStyle = p.contrast ? (p.dark ? '#ffffff' : '#000000') : amber;
        g.fillRect(jx, jy + jh - level, jw, level);
        if (!p.contrast) g.fillStyle = 'rgba(255, 236, 180, 0.7)', g.fillRect(jx, jy + jh - level, jw, 2);
        g.restore();
        jar();
        [g.lineWidth, g.strokeStyle] = [2, p.contrast ? (p.dark ? '#ffffff' : '#000000') : 'rgba(215, 232, 248, 0.65)'];
        g.stroke();
        g.beginPath();
        g.roundRect(jx + jw * 0.16, jy, jw * 0.68, jh * 0.13, 3);
        g.fillStyle = p.contrast ? (p.dark ? '#ffffff' : '#000000') : '#b88f45';
        g.fill();
      }
    }
  },
  look: (t) => JSON.stringify([t.kind, t.w, t.h, t.selected, 'owner' in t && t.owner, 'face' in t && t.face, 'open' in t && t.open, 'gone' in t && t.gone, 'lit' in t && t.lit, 'lamps' in t && [t.lamps, t.active], 'left' in t && t.left, t.kind === 'lamp' && t.select !== undefined]),
  height: (t) => (t.kind === 'lamp' ? 3 : 0),
  cut: (t) => t.kind === 'lamp',

  moments(next, prev, fx) {
    if (next.moves <= prev.moves) return;
    const { x, y, size } = next.board;
    for (const { at, owner } of next.out) {
      const [q, r] = at.split(',').map(Number);
      const spot = { x: x + (q + 0.5) * size, y: y + (r + 0.5) * size };
      fx.burst(spot, { colour: SIDES[owner].glass, count: 34, reach: size * 1.3 });
      fx.ring(spot, { colour: '#fff3cf', radius: size * 0.9 });
    }
  },
};
