// Loaded Words' look: a grocer's counter in oxblood leather, letterpress words on cream card, and two pairs of scales, one brass and one
// blued steel. Brass is always round and Slate always six-sided, so neither team leans on colour alone.
import { cardStock, darker, lighter, outline, words, type G, type Paint, type TableArt } from '@boardgamecommons/presentation';
import { INK, plateOf, type Team, type Thing, type WordsScene } from './model.ts';

const METAL: Record<Team, string> = { Brass: '#c8963c', Slate: '#5f87a8' };
const CARD = '#f6ecd6';
const PRINT = '#2a1c10';
const SERIF = 'Georgia, "Times New Roman", serif';
const line = (p: Paint) => (p.dark ? '#ffffff' : '#000000');
const ground = (p: Paint) => (p.dark ? '#000000' : '#ffffff');

/** A team's weight, seen from above: round for Brass, six-sided for Slate. */
function weight(g: G, team: Team, x: number, y: number, r: number, p: Paint, text = ''): void {
  g.save();
  g.beginPath();
  if (team === 'Brass') g.arc(x, y, r, 0, Math.PI * 2);
  else for (let i = 0; i < 6; i++) g[i ? 'lineTo' : 'moveTo'](x + r * 1.06 * Math.cos((i * Math.PI) / 3), y + r * 1.06 * Math.sin((i * Math.PI) / 3));
  g.closePath();
  if (p.contrast) g.fillStyle = ground(p);
  else {
    const lit = g.createLinearGradient(x - r, y - r, x + r, y + r);
    lit.addColorStop(0, lighter(METAL[team], 0.5));
    lit.addColorStop(0.5, METAL[team]);
    lit.addColorStop(1, darker(METAL[team], 0.35));
    g.fillStyle = lit;
  }
  g.fill();
  [g.lineWidth, g.strokeStyle] = [Math.max(1.2, r * 0.1), p.contrast ? line(p) : darker(METAL[team], 0.5)];
  g.stroke();
  if (text) {
    [g.font, g.fillStyle, g.textAlign, g.textBaseline] = [`700 ${r * 1.2}px ${SERIF}`, p.contrast ? line(p) : '#1c120a', 'center', 'middle'];
    g.fillText(text, x, y + r * 0.08);
  }
  g.restore();
}

function printed(g: G, word: string, w: number, h: number, size: number, p: Paint, cy = h / 2): void {
  // Longer words are set a little smaller, so that every word stays on one line.
  words(g, word, { cx: w / 2, top: cy - size * 0.62 * p.textScale, width: w - 10, height: size * 1.3 * p.textScale, size, colour: p.contrast ? line(p) : PRINT, font: SERIF, weight: 700 }, p);
}

function card(g: G, w: number, h: number, p: Paint, colour = CARD): void {
  if (!p.contrast) return cardStock(g, w, h, { radius: 8, colour }, p);
  g.beginPath();
  g.roundRect(0, 0, w, h, 8);
  g.fillStyle = ground(p);
  g.fill();
  [g.lineWidth, g.strokeStyle] = [2, line(p)];
  g.stroke();
}

function panel(g: G, w: number, h: number, p: Paint, edge: string, k = 0.34): void {
  g.beginPath();
  g.roundRect(0, 0, w, h, 12);
  g.fillStyle = p.contrast ? ground(p) : `rgba(18, 6, 8, ${k})`;
  g.fill();
  [g.lineWidth, g.strokeStyle] = [1.5, p.contrast ? line(p) : edge];
  g.stroke();
}

/** A post, a beam that leans and two pans hung from it. The words are pieces of their own that lie on the pans. */
function scales(g: G, t: Extract<Thing, { kind: 'scale' }>, p: Paint): void {
  const small = t.h < 90;
  const [cx, cy] = [t.w / 2, t.h * (small ? 0.5 : 0.46)];
  const metal = p.contrast ? line(p) : METAL[t.team];
  const drop = (small ? 5 : 10) * t.lean;
  const arm = t.w / 2 - (small ? 44 : 70);
  panel(g, t.w, t.h, p, t.live ? METAL[t.team] : 'rgba(255, 235, 205, 0.14)', t.live ? 0.5 : 0.26);
  if (t.target) outline(g, t.w, t.h, { radius: 12, state: 'legal' }, p);
  g.save();
  g.globalAlpha = t.live || t.lean || p.contrast ? 1 : 0.45;
  [g.lineCap, g.strokeStyle] = ['round', metal];
  g.lineWidth = small ? 3 : 6;
  g.beginPath();
  g.moveTo(cx, cy);
  g.lineTo(cx, t.h - (small ? 21 : 42));
  g.stroke();
  g.beginPath();
  g.moveTo(cx - arm, cy - drop);
  g.lineTo(cx + arm, cy + drop);
  g.stroke();
  // The pans show under the words.
  for (const side of [-1, 1]) {
    const [x, y] = [cx + side * arm, t.h * 0.4 + side * drop + (small ? 17 : 29)];
    g.beginPath();
    g.moveTo(x - arm * 0.62, y);
    g.quadraticCurveTo(x, y + (small ? 7 : 15), x + arm * 0.62, y);
    g.stroke();
  }
  weight(g, t.team, cx, t.h - (small ? 12 : 24), small ? 10 : 19, p, String(t.points));
  g.restore();
}

export const art: TableArt<WordsScene> = {
  surface: { material: 'linen', tint: '#3d1a1f' },

  piece(g, t, p) {
    const { w, h } = t;
    if (t.kind === 'word') {
      const small = h < 60;
      card(g, w, h, p, t.mark ? '#ffe9ad' : CARD);
      if (t.open && !t.selected) outline(g, w, h, { radius: 8, state: 'legal' }, p);
      if (t.selected || t.mark) outline(g, w, h, { radius: 8, state: 'chosen' }, p);
      printed(g, t.word, w, h, small ? 21 : h > 120 ? 34 : 33, p);
      const r = small ? 8 : 12;
      (['Brass', 'Slate'] as const).forEach((team, k) => {
        const x = k ? w - r - 5 : r + 5;
        if (t.votes[k]) weight(g, team, x, h - r - 4, r, p, String(t.votes[k]));
        if (t.off[k]) {
          // Tried and wrong: the team's weight, struck through.
          weight(g, team, x, r + 4, r * 0.8, p);
          [g.lineWidth, g.strokeStyle, g.lineCap] = [small ? 2.5 : 3.5, p.contrast ? line(p) : '#8e1f1f', 'round'];
          g.beginPath();
          g.moveTo(x - r, r + 4 + r);
          g.lineTo(x + r, 4);
          g.stroke();
        }
      });
    } else if (t.kind === 'slip') {
      card(g, w, h, p, t.heavy ? '#fff6dc' : t.own === 'Slate' ? '#e4ebf0' : '#f3e4c0');
      if (t.open && !t.selected) outline(g, w, h, { radius: 8, state: 'legal' }, p);
      if (t.selected) outline(g, w, h, { radius: 8, state: 'chosen' }, p);
      printed(g, t.word, w, h, h < 40 ? 16 : h < 50 ? 25 : h < 60 ? 20 : 30, p);
      if (t.heavy) {
        [g.lineWidth, g.strokeStyle] = [h < 40 ? 2 : 3, p.contrast ? line(p) : PRINT];
        g.beginPath();
        g.moveTo(w * 0.2, h - 5);
        g.lineTo(w * 0.8, h - 5);
        g.stroke();
      }
    } else if (t.kind === 'scale') scales(g, t, p);
    else if (t.kind === 'notch') {
      card(g, w, h, p, '#f3e4c0');
      outline(g, w, h, { radius: 8, state: t.selected ? 'chosen' : 'legal' }, p);
      const [cx, cy, arm, d] = [w / 2, h * 0.32, w * 0.3, h * 0.085 * t.tip];
      [g.lineWidth, g.strokeStyle, g.lineCap] = [h * 0.055, p.contrast ? line(p) : darker(METAL[t.team], 0.45), 'round'];
      g.beginPath();
      g.moveTo(cx - arm, cy - d);
      g.lineTo(cx + arm, cy + d);
      g.moveTo(cx, cy);
      g.lineTo(cx, h * 0.52);
      g.stroke();
      const heavy = Math.sign(t.tip);
      weight(g, t.team, cx + arm * heavy, cy + Math.abs(d) - h * 0.09, h * (Math.abs(t.tip) === 2 ? 0.12 : 0.07), p);
      printed(g, t.word, w, h, h < 70 ? 14 : 20, p, h * 0.76);
    } else if (t.kind === 'team') {
      panel(g, w, h, p, METAL[t.team], 0.5);
      const small = h < 60;
      weight(g, t.team, small ? 14 : 28, small ? 13 : 25, small ? 8 : 13, p);
    } else if (t.kind === 'seat') {
      if (t.active) outline(g, w, h, { radius: 10, state: 'legal', colour: INK[t.team] }, p);
      if (t.job) {
        // The weigher keeps a small pair of scales, and the loader a weight to put on.
        const [x, y, r] = [w - (h < 70 ? 8 : 14), h < 70 ? 8 : 14, h < 70 ? 6 : 10];
        if (t.job === 'loader') return weight(g, t.team, x, y, r * 0.8, p);
        [g.lineWidth, g.strokeStyle] = [r * 0.3, p.contrast ? line(p) : INK[t.team]];
        g.beginPath();
        g.moveTo(x - r, y - r * 0.5);
        g.lineTo(x + r, y - r * 0.5);
        g.moveTo(x, y - r);
        g.lineTo(x, y + r);
        g.moveTo(x - r * 0.5, y + r);
        g.lineTo(x + r * 0.5, y + r);
        g.stroke();
        for (const s of [-1, 1]) {
          g.beginPath();
          g.arc(x + s * r * 0.9, y - r * 0.2, r * 0.45, 0, Math.PI);
          g.stroke();
        }
      }
    } else panel(g, w, h, p, METAL[t.team], 0.3);
  },

  look: (t) => JSON.stringify([t.kind, t.w, t.h, t.selected, Object.entries(t).filter(([k]) => ['word', 'mark', 'open', 'votes', 'off', 'heavy', 'own', 'team', 'lean', 'live', 'target', 'points', 'tip', 'active', 'job'].includes(k))]),
  height: (t) => (t.kind === 'word' || t.kind === 'slip' ? 1 : t.kind === 'notch' ? 0.6 : 0),

  moments(next, prev, fx) {
    if (!next.ended || next.ended.round === prev.ended?.round) return;
    for (const [team, r] of Object.entries(next.ended.results)) {
      if (!r.right) continue;
      const colour = INK[team as Team];
      fx.burst(plateOf(team as Team), { colour, count: 18 });
      fx.rise(plateOf(team as Team), `${r.named} +${r.points}`, { colour, size: next.narrow ? 24 : 38 });
    }
  },
};
