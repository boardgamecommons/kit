// Hearts on the PixiJS stage: a dark baize table, seat plates round its edge and paper cards with soft shadows.
import { BlurFilter, Container, FillGradient, Graphics, Text } from 'pixi.js';
import { HC_MARK, token } from '@boardgamecommons/presentation';
import type { DrawContext } from '@boardgamecommons/presentation';
import { ink, rank, suit, SUIT_SYM, type HeartsScene, type Thing } from './model.ts';

const text = (s: string, size: number, fill: string, ctx: DrawContext, bold = true) =>
  new Text({ text: s, style: { fontFamily: 'system-ui, sans-serif', fontSize: size * Math.min(ctx.textScale, 1.4), fontWeight: bold ? 'bold' : 'normal', fill, align: 'center' } });

function face(card: string, w: number, h: number, ctx: DrawContext): Container {
  const c = new Container();
  c.addChild(new Graphics().roundRect(0, 0, w, h, 8).fill('#fbf8f1').stroke({ width: 1.5, color: '#b9b2a4' }));
  const corner = text(`${rank(card)}\n${SUIT_SYM[suit(card)]}`, w * 0.26, ink(card), ctx);
  corner.style.align = 'left';
  corner.style.lineHeight = w * 0.27;
  corner.position.set(5, 3);
  const pip = text(SUIT_SYM[suit(card)], w * 0.6, ink(card), ctx);
  pip.anchor.set(0.5);
  pip.position.set(w * 0.58, h * 0.6);
  c.addChild(corner, pip);
  return c;
}

function thing(t: Thing, ctx: DrawContext): Container {
  const c = new Container();
  if (t.kind === 'hand' || t.kind === 'played') {
    const lift = t.kind === 'hand' && t.selected ? 14 : 0;
    const drag = t.kind === 'hand' && ctx.drag?.id === t.id ? ctx.drag : null;
    c.position.set(t.x + (drag?.dx ?? 0), t.y - lift + (drag?.dy ?? 0));
    const shadow = new Graphics().roundRect(2, 4, t.w, t.h, 8).fill({ color: 0x000000, alpha: 0.35 });
    if (ctx.tier === 'ultra') shadow.filters = [new BlurFilter({ strength: 4 })];
    c.addChild(shadow, face(t.card, t.w, t.h, ctx));
    if (t.kind === 'hand') {
      const ring = () => new Graphics().roundRect(-3, -3, t.w + 6, t.h + 6, 10);
      if (ctx.contrast && (t.selected || t.legal)) c.addChild(ring().stroke({ width: 9, color: HC_MARK.halo }), ring().stroke({ width: 4, color: t.selected ? HC_MARK.chosen : HC_MARK.legal }));
      else if (t.selected || t.legal) c.addChild(ring().stroke({ width: t.selected ? 4 : 2.5, color: t.selected ? '#f0c060' : '#7fd29b' }));
      if (!t.legal && !t.selected) c.addChild(new Graphics().roundRect(0, 0, t.w, t.h, 8).fill({ color: 0x0b1a12, alpha: 0.35 }));
    } else if (t.led) c.addChild(new Graphics().roundRect(-3, -3, t.w + 6, t.h + 6, 10).stroke({ width: 2, color: '#f0c060', alpha: 0.8 }));
  } else if (t.kind === 'slot') {
    c.position.set(t.x, t.y);
    c.addChild(new Graphics().roundRect(0, 0, t.w, t.h, 8).stroke({ width: 2, color: '#d7e6dc', alpha: 0.35 }));
    if (t.note) {
      const n = text(t.note, 14, '#d7e6dc', ctx, false);
      n.anchor.set(0.5);
      n.position.set(t.w / 2, t.h / 2);
      c.addChild(n);
    }
  } else if (t.kind === 'seat') {
    c.position.set(t.x, t.y);
    const colour = token(`--bgc-seat-${t.index % 4}`) || '#1f5fa8';
    c.addChild(new Graphics().roundRect(0, 0, t.w, t.h, 12).fill({ color: '#0b1a12', alpha: 0.55 }).stroke({ width: t.active ? 3 : 1.5, color: t.active ? '#f0c060' : colour }));
    const name = text(t.name, 15, '#f4f1ea', ctx);
    name.position.set(10, 6);
    const score = text(String(t.score), 22, '#f0c060', ctx);
    score.anchor.set(1, 0);
    score.position.set(t.w - 10, 4);
    const detail = text(t.detail, 12, '#cfe0d5', ctx, false);
    detail.position.set(10, t.h - 22);
    c.addChild(name, score, detail);
  } else {
    c.position.set(t.x, t.y);
    if (t.big) c.addChild(new Graphics().roundRect(0, 0, t.w, t.h, 14).fill({ color: '#0b1a12', alpha: 0.7 }).stroke({ width: 2, color: '#f0c060' }));
    const n = text(t.text, t.big ? 18 : 16, '#f4f1ea', ctx, t.big);
    n.anchor.set(0.5);
    n.position.set(t.w / 2, t.h / 2);
    c.addChild(n);
  }
  return c;
}

export function draw(layer: Container, scene: HeartsScene, ctx: DrawContext): void {
  const baize = ctx.tier === 'low' ? '#1d4a35' : new FillGradient({ type: 'radial', center: { x: 0.5, y: 0.42 }, innerRadius: 0, outerCenter: { x: 0.5, y: 0.5 }, outerRadius: 0.8, colorStops: [{ offset: 0, color: '#2b6a4b' }, { offset: 1, color: '#0f2e20' }] });
  layer.addChild(new Graphics().roundRect(0, 0, scene.width, scene.height, 24).fill(baize));
  const order = [...scene.items].sort((a, b) => Number(ctx.drag?.id === a.id) - Number(ctx.drag?.id === b.id));
  for (const t of order) layer.addChild(thing(t, ctx));
}
