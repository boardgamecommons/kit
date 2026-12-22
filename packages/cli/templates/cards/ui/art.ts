// Suit Streak's look, painted with ordinary 2D canvas calls. Paint each thing once, from (0, 0) to (w, h): the Kit draws it on the GPU stage and
// on the Compatibility renderer, moves it between places, lifts it, and casts its shadow. Change anything here and see it at once in `bgc dev`.
import { cardFan, cardStock, darker, lighter, outline, words, type G, type Paint, type TableArt } from '@boardgamecommons/presentation';
import { SUITS, suitOf, type CardData, type TableScene } from './model.ts';

const GOLD = '#d9b26a';
const NIGHT = '#1d2740';

/** A card's face: its art behind a banner in the suit's colour, its value on a disc. */
function face(g: G, w: number, h: number, c: CardData, p: Paint): void {
  const suit = suitOf(c.suit);
  cardStock(g, w, h, { radius: w * 0.07 }, p);
  const m = w * 0.055;
  const art = { w: w - m * 2, h: h * 0.56 };
  g.save();
  g.beginPath();
  g.roundRect(m, m, art.w, art.h, w * 0.04);
  g.clip();
  g.fillStyle = suit.colour;
  g.fillRect(m, m, art.w, art.h);
  const img = c.image ? p.image(c.image) : null;
  if (img) {
    // Cover the window, whatever shape the picture is.
    const k = Math.max(art.w / img.naturalWidth, art.h / img.naturalHeight);
    const [iw, ih] = [img.naturalWidth * k, img.naturalHeight * k];
    g.drawImage(img, m + (art.w - iw) / 2, m + (art.h - ih) / 2, iw, ih);
  }
  g.restore();

  // The banner overlaps the art, so the two read as one picture.
  const band = { y: m + art.h - h * 0.055, h: h * 0.125 };
  g.beginPath();
  g.roundRect(m * 0.55, band.y, w - m * 1.1, band.h, band.h * 0.22);
  if (p.contrast) g.fillStyle = suit.colour;
  else {
    const dye = g.createLinearGradient(0, band.y, 0, band.y + band.h);
    dye.addColorStop(0, lighter(suit.colour, 0.14));
    dye.addColorStop(1, darker(suit.colour, 0.22));
    g.fillStyle = dye;
  }
  g.fill();
  words(g, c.name, { cx: w / 2, top: band.y + band.h * 0.2, width: w * 0.8, height: band.h * 0.68, size: h * 0.066, colour: '#ffffff', font: 'Georgia, serif', weight: 700 }, p);
  words(g, c.text, { cx: w / 2, top: band.y + band.h + h * 0.05, width: w * 0.8, height: h * 0.2, size: h * 0.058, colour: p.contrast ? '#000000' : '#3b3128' }, p);

  // The value, with the suit's mark under it, top left, where a fanned hand still shows it.
  const r = w * 0.145;
  const [cx, cy] = [m + r * 0.82, m + r * 0.82];
  g.beginPath();
  g.arc(cx, cy, r, 0, Math.PI * 2);
  g.fillStyle = p.contrast ? '#ffffff' : '#fdf6e3';
  g.fill();
  [g.lineWidth, g.strokeStyle] = [w * 0.022, suit.colour];
  g.stroke();
  g.fillStyle = suit.colour;
  [g.textAlign, g.textBaseline] = ['center', 'middle'];
  g.font = `700 ${r * 1.12}px Georgia, serif`;
  g.fillText(c.value, cx, cy - r * 0.14);
  g.font = `${r * 0.5}px system-ui, sans-serif`;
  g.fillText(suit.mark, cx, cy + r * 0.58);
}

/** The back: a compass star on midnight blue. */
function back(g: G, w: number, h: number, p: Paint): void {
  cardStock(g, w, h, { radius: w * 0.07 }, p);
  const m = w * 0.055;
  g.beginPath();
  g.roundRect(m, m, w - m * 2, h - m * 2, w * 0.045);
  g.fillStyle = p.contrast ? NIGHT : p.material('linen', NIGHT);
  g.fill();
  [g.strokeStyle, g.lineWidth] = [GOLD, w * 0.012];
  g.beginPath();
  g.roundRect(m * 1.9, m * 1.9, w - m * 3.8, h - m * 3.8, w * 0.03);
  g.stroke();
  g.save();
  g.translate(w / 2, h / 2);
  for (const [n, long, wide] of [[8, 0.2, 0.05], [4, 0.33, 0.075]]) {
    for (let i = 0; i < n; i++) {
      g.save();
      g.rotate((i * Math.PI * 2) / n + (n === 8 ? Math.PI / 8 : 0));
      for (const side of [-1, 1]) {
        g.beginPath();
        g.moveTo(0, -w * long);
        g.lineTo(side * w * wide, -w * wide);
        g.lineTo(0, 0);
        g.closePath();
        g.fillStyle = side < 0 ? GOLD : darker(GOLD, 0.38);
        g.fill();
      }
      g.restore();
    }
  }
  g.beginPath();
  g.arc(0, 0, w * 0.37, 0, Math.PI * 2);
  g.stroke();
  g.restore();
}

/** The seal on a card that would score double. */
function seal(g: G, cx: number, cy: number, r: number, p: Paint): void {
  g.save();
  if (!p.contrast) [g.shadowColor, g.shadowBlur] = ['#ffcf5c', 9 * p.scale];
  g.beginPath();
  for (let i = 0; i < 24; i++) {
    const [a, k] = [(i * Math.PI) / 12, i % 2 ? r * 0.88 : r * 1.06];
    g.lineTo(cx + Math.cos(a) * k, cy + Math.sin(a) * k);
  }
  g.closePath();
  g.fillStyle = p.contrast ? '#000000' : GOLD;
  g.fill();
  g.shadowColor = 'transparent';
  [g.lineWidth, g.strokeStyle] = [r * 0.08, p.contrast ? '#ffffff' : '#fff1c9'];
  g.stroke();
  [g.fillStyle, g.textAlign, g.textBaseline, g.font] = [p.contrast ? '#ffffff' : '#2b1a08', 'center', 'middle', `800 ${r * 1.02}px system-ui, sans-serif`];
  g.fillText('×2', cx, cy + r * 0.06);
  g.restore();
}

export const art: TableArt<TableScene> = {
  surface: { material: 'walnut', tint: '#4b3021' },

  board(g, s, p) {
    // A linen play mat, stitched round the edge, with a place for the row of played cards.
    const { x, y, w, h } = s.mat;
    g.save();
    if (!p.contrast) [g.shadowColor, g.shadowBlur, g.shadowOffsetY] = ['rgba(0, 0, 0, 0.55)', 22 * p.scale, 7 * p.scale];
    g.beginPath();
    g.roundRect(x, y, w, h, 18);
    g.fillStyle = p.contrast ? (p.dark ? '#000000' : '#ffffff') : p.material('linen', '#27375a');
    g.fill();
    g.restore();
    const line = p.contrast ? (p.dark ? '#ffffff' : '#000000') : GOLD;
    [g.strokeStyle, g.lineWidth] = [line, 1.75];
    g.setLineDash([8, 5]);
    g.beginPath();
    g.roundRect(x + 7, y + 7, w - 14, h - 14, 12);
    g.stroke();
    g.setLineDash([]);
    g.globalAlpha = p.contrast ? 1 : 0.55;
    g.beginPath();
    const [first, last] = [s.row[0], s.row[s.row.length - 1]];
    g.roundRect(first.x + 3, first.y + 3, last.x - first.x + s.card.w - 6, s.card.h - 6, s.card.w * 0.07);
    g.stroke();
  },
  boardKey: (s) => JSON.stringify(s.mat),

  piece(g, t, p) {
    if (t.kind === 'card') {
      face(g, t.w, t.h, t.card, p);
      if (t.doubles) seal(g, t.w * 0.83, t.w * 0.17, t.w * 0.135, p);
      if (t.selected) outline(g, t.w, t.h, { radius: t.w * 0.07, state: 'chosen' }, p);
      else if (t.moveIndex !== undefined) outline(g, t.w, t.h, { radius: t.w * 0.07, state: 'legal' }, p);
    } else if (t.kind === 'deck') {
      if (!t.count) {
        // Its place on the mat, once the last card has gone.
        g.beginPath();
        g.roundRect(3, 3, t.w - 6, t.h - 6, t.w * 0.07);
        [g.lineWidth, g.strokeStyle, g.globalAlpha] = [1.75, p.contrast ? (p.dark ? '#ffffff' : '#000000') : GOLD, p.contrast ? 1 : 0.55];
        g.stroke();
        // The three suits, stamped into the cloth.
        Object.values(SUITS).forEach(({ mark }, i) => {
          [g.fillStyle, g.textAlign, g.textBaseline, g.font] = [g.strokeStyle, 'center', 'middle', `${t.w * 0.2}px system-ui, sans-serif`];
          g.fillText(mark, t.w * (0.26 + i * 0.24), t.h / 2);
        });
        return;
      }
      // As many cards deep as there are cards left, up to eight.
      for (let i = Math.min(8, t.count) - 1; i >= 0; i--) {
        g.save();
        g.translate(-i * 0.5, i * 1.1);
        if (i) cardStock(g, t.w, t.h, { radius: t.w * 0.07, colour: i % 2 ? '#d8cdb4' : '#f3ead6' }, p);
        else back(g, t.w, t.h, p);
        g.restore();
      }
    } else if (t.kind === 'seat' || t.kind === 'you') {
      g.beginPath();
      g.roundRect(0, 0, t.w, t.h, 12);
      g.fillStyle = p.contrast ? (p.dark ? '#000000' : '#ffffff') : 'rgba(12, 7, 4, 0.5)';
      g.fill();
      if (p.contrast) [g.lineWidth, g.strokeStyle] = [2, p.dark ? '#ffffff' : '#000000'], g.stroke();
      if (t.active) outline(g, t.w, t.h, { radius: 12, state: 'chosen' }, p);
      if (t.kind === 'seat') g.translate(t.w * 0.04, t.h * 0.1), cardFan(g, t.w * 0.42, t.h * 0.84, t.cards, p, back);
    }
  },
  height: (t) => (t.kind === 'card' ? 1 : t.kind === 'deck' && t.count ? 3 : 0),

  moments(next, prev, fx) {
    if (!next.play || next.play.card === prev.play?.card) return;
    const { card, points, doubled } = next.play;
    fx.rise(`card:${card}`, `+${points}`, { size: next.card.w * 0.3 });
    if (doubled) fx.burst(`card:${card}`, { count: 30, reach: next.card.h * 0.75 });
    fx.ring(`card:${card}`, { radius: next.card.h * 0.7 });
  },
};
