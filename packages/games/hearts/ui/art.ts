// Hearts' look: ivory cards on bottle-green baize, gold thread sewn into the cloth, burgundy engraved backs. Painted once here; the Kit draws it
// on the GPU stage and on Compatibility, moves the cards and casts their shadows.
import { cardBack, cardFan, HC_MARK, outline, playingCard, type TableArt } from '@boardgamecommons/presentation';
import { rank, suit, type HeartsScene } from './model.ts';

const GOLD = '#d9b56a';

export const art: TableArt<HeartsScene> = {
  surface: { material: 'felt', tint: '#14503f' },

  board(g, s, p) {
    const ink = p.contrast ? (p.dark ? '#ffffff' : '#000000') : GOLD;
    // The other players' hands touch the cloth, until the match is over and they hold none.
    if (!p.contrast && s.places.length)
      for (const t of s.items) {
        if (t.kind !== 'seat' || t.you) continue;
        const [cx, cy] = [t.x + t.w / 2, t.y + t.h * 0.86];
        const pool = g.createRadialGradient(0, 0, 0, 0, 0, t.w * 0.46);
        pool.addColorStop(0, 'rgba(0, 0, 0, 0.5)');
        pool.addColorStop(1, 'rgba(0, 0, 0, 0)');
        g.save();
        g.translate(cx, cy);
        g.scale(1, 0.34);
        g.fillStyle = pool;
        g.fillRect(-t.w, -t.w, t.w * 2, t.w * 2);
        g.restore();
      }
    const { w, h } = s.card;
    // A place for each card, stitched in gold.
    for (const at of s.places) {
      g.save();
      g.translate(at.x + w / 2, at.y + h / 2);
      g.rotate((at.tilt * Math.PI) / 180);
      g.beginPath();
      g.roundRect(-w / 2 - 5, -h / 2 - 5, w + 10, h + 10, w * 0.12);
      if (!p.contrast) {
        g.fillStyle = 'rgba(0, 0, 0, 0.13)';
        g.fill();
      }
      [g.lineWidth, g.strokeStyle, g.globalAlpha] = [1.75, ink, p.contrast ? 1 : 0.6];
      g.setLineDash([7, 4]);
      g.stroke();
      g.restore();
    }
  },
  boardKey: (s) => `${s.card.w}:${s.places.length}`,

  piece(g, t, p) {
    if (t.kind === 'zone') return;
    if (t.kind === 'card') {
      playingCard(g, t.w, t.h, { rank: rank(t.card), suit: suit(t.card) }, p);
      const radius = t.w * 0.09;
      if (t.shade) {
        g.beginPath();
        g.roundRect(0, 0, t.w, t.h + 1.6, radius);
        g.fillStyle = p.contrast ? 'rgba(128, 128, 128, 0.55)' : 'rgba(8, 40, 30, 0.42)';
        g.fill();
      } else if (t.selected || t.won) outline(g, t.w, t.h, { radius, state: 'chosen' }, p);
      else if (t.moveIndex !== undefined && p.contrast) outline(g, t.w, t.h, { radius, state: 'legal' }, p);
    } else if (t.kind === 'taken') {
      // Each trick lies across the one before, so they can be counted.
      for (let i = 0; i < Math.min(t.tricks, 13); i++) {
        g.save();
        g.translate(t.w / 2, t.h / 2 - i * t.h * 0.035);
        if (i % 2) g.rotate(-0.24);
        g.translate(-t.w / 2, -t.h / 2);
        cardBack(g, t.w, t.h, {}, p);
        g.restore();
      }
    } else if (t.kind === 'seat') {
      const edge = p.contrast ? (t.active ? HC_MARK.chosen : p.dark ? '#ffffff' : '#000000') : t.active ? '#ffcf5c' : null;
      if (t.you) {
        g.beginPath();
        g.roundRect(0, 0, t.w, t.h, 12);
        g.fillStyle = p.contrast ? (p.dark ? '#000000' : '#ffffff') : 'rgba(0, 0, 0, 0.26)';
        g.fill();
        if (edge) outline(g, t.w, t.h, { radius: 12, state: t.active ? 'chosen' : 'legal' }, p);
      } else {
        if (t.cards) cardFan(g, t.w, t.h, t.cards, p);
        // Whose turn it is: a bar of light at the foot of the fan.
        if (t.active) {
          g.beginPath();
          g.roundRect(t.w * 0.2, t.h - 3, t.w * 0.6, 6, 3);
          g.fillStyle = edge ?? '#ffcf5c';
          if (p.contrast) [g.lineWidth, g.strokeStyle] = [4, HC_MARK.halo], g.stroke();
          else [g.shadowColor, g.shadowBlur] = ['#ffcf5c', 16 * p.scale];
          g.fill();
        }
      }
    } else {
      g.beginPath();
      g.roundRect(0, 0, t.w, t.h, 6);
      g.fillStyle = p.material('paper', '#f6ecd4');
      g.fill();
      [g.lineWidth, g.strokeStyle] = [1.5, p.contrast ? '#000000' : '#b99a5c'];
      for (const m of p.contrast ? [0] : [9, 13]) {
        g.beginPath();
        g.roundRect(m, m, t.w - m * 2, t.h - m * 2, 3);
        g.stroke();
      }
    }
  },

  look: (t) => {
    if (t.kind === 'card') return `card:${t.card}:${t.w}:${t.shade}:${Boolean(t.selected || t.won)}:${t.moveIndex !== undefined}`;
    if (t.kind === 'zone') return 'zone';
    if (t.kind === 'taken') return `taken:${t.w}:${t.tricks}`;
    return t.kind === 'seat' ? `seat:${t.w}:${t.cards}:${t.active}:${t.you}` : `sheet:${t.w}`;
  },
  height: (t) => (t.kind === 'card' ? 1 : t.kind === 'sheet' ? 2 : 0),

  moments(next, prev, fx) {
    if (!next.taken || prev.taken) return;
    const { by, points, queen } = next.taken;
    if (points) fx.rise(by, `+${points}`, { colour: queen ? '#ffb3b3' : '#fff6dd', size: next.card.w * 0.42 });
    if (queen) fx.burst(by, { colour: '#ff6b6b', count: 34, reach: next.card.h });
    else if (points) fx.burst(by, { colour: '#ff9c9c', count: 10 + points * 3, reach: next.card.h * 0.7 });
    fx.ring(by, { radius: next.card.h * 0.8 });
  },
};
