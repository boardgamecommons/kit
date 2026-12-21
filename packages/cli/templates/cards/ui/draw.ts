// Suit Streak on the PixiJS stage. Draws only what model.ts put in the Scene.
import { BlurFilter, Container, FillGradient, Graphics, Sprite, Text } from 'pixi.js';
import { SEAT_SHAPES } from '@boardgamecommons/core';
import { HC_MARK, token } from '@boardgamecommons/presentation';
import type { DrawContext } from '@boardgamecommons/presentation';
import { suitOf, type CardData, type TableScene, type Thing } from './model.ts';


const text = (s: string, size: number, fill: string, ctx: DrawContext, weight: 'normal' | 'bold' = 'bold', wrap?: number) =>
  new Text({ text: s, style: { fontFamily: 'system-ui, sans-serif', fontSize: size * Math.min(ctx.textScale, 1.4), fontWeight: weight, fill, wordWrap: !!wrap, wordWrapWidth: wrap ?? 0, align: 'center' } });

function shadow(w: number, h: number, ctx: DrawContext, lift = 0) {
  const g = new Graphics().roundRect(4, 8 + lift / 2, w, h, 14).fill({ color: 0x000000, alpha: 0.28 });
  if (ctx.tier === 'ultra') g.filters = [new BlurFilter({ strength: 6 })];
  return g;
}

function face(c: CardData, w: number, h: number, ctx: DrawContext): Container {
  const box = new Container();
  const suit = suitOf(c.suit);
  box.addChild(new Graphics().roundRect(0, 0, w, h, 14).fill('#f8f1e3').stroke({ width: 3, color: suit.colour }));
  const art = { x: 12, y: 44, w: w - 24, h: h * 0.42 };
  const glow = new FillGradient({ type: 'linear', start: { x: 0, y: 0 }, end: { x: 0, y: 1 }, colorStops: [{ offset: 0, color: suit.colour }, { offset: 1, color: '#1d1b18' }] });
  box.addChild(new Graphics().roundRect(art.x, art.y, art.w, art.h, 8).fill(ctx.contrast ? suit.colour : glow));
  const tex = c.image ? ctx.texture(c.image) : null;
  if (tex) {
    const s = new Sprite(tex);
    s.position.set(art.x, art.y);
    s.setSize(art.w, art.h);
    box.addChild(s);
  }
  const value = text(c.value, 30, suit.colour, ctx);
  value.position.set(14, 6);
  const mark = text(suit.mark, 22, suit.colour, ctx);
  mark.anchor.set(1, 0);
  mark.position.set(w - 14, 10);
  const name = text(c.name, 17, '#1d1b18', ctx, 'bold', w - 16);
  name.anchor.set(0.5, 0);
  name.position.set(w / 2, art.y + art.h + 10);
  const blurb = text(c.text, 13, ctx.contrast ? '#000000' : '#55504a', ctx, 'normal', w - 20);
  blurb.anchor.set(0.5, 0);
  blurb.position.set(w / 2, name.y + name.height + 4);
  box.addChild(value, mark, name, blurb);
  return box;
}

function back(w: number, h: number): Graphics {
  const g = new Graphics().roundRect(0, 0, w, h, 12).fill('#5a2f1e').stroke({ width: 3, color: '#d9b26a' });
  g.roundRect(10, 10, w - 20, h - 20, 8).stroke({ width: 2, color: '#d9b26a', alpha: 0.6 });
  g.circle(w / 2, h / 2, Math.min(w, h) / 5).stroke({ width: 2, color: '#d9b26a', alpha: 0.8 });
  return g;
}

function thing(t: Thing, ctx: DrawContext): Container {
  const c = new Container();
  c.position.set(t.x, t.y);
  if (t.kind === 'card') {
    const lift = t.selected ? 26 : 0;
    const d = ctx.drag?.id === t.id ? ctx.drag : null;
    c.position.set(t.x + (d?.dx ?? 0), t.y - lift + (d?.dy ?? 0));
    c.addChild(shadow(t.w, t.h, ctx, lift));
    const ring = () => new Graphics().roundRect(-5, -5, t.w + 10, t.h + 10, 18);
    if (ctx.contrast && (t.legal || t.selected)) c.addChild(ring().stroke({ width: 10, color: HC_MARK.halo }), ring().stroke({ width: 5, color: t.selected ? HC_MARK.chosen : HC_MARK.legal }));
    else if (t.legal || t.selected) c.addChild(ring().stroke({ width: t.selected ? 5 : 3, color: t.selected ? '#f0c060' : '#9fd8b0', alpha: t.selected ? 1 : 0.7 }));
    c.addChild(face(t.card, t.w, t.h, ctx));
  } else if (t.kind === 'played') {
    if (t.card) {
      c.addChild(shadow(t.w, t.h, ctx));
      c.addChild(face(t.card, t.w, t.h, ctx));
    } else {
      c.addChild(new Graphics().roundRect(0, 0, t.w, t.h, 14).stroke({ width: 3, color: '#f1e6cf', alpha: 0.5 }));
      const l = text('Play here', 18, '#f1e6cf', ctx, 'normal');
      l.anchor.set(0.5);
      l.position.set(t.w / 2, t.h / 2);
      c.addChild(l);
    }
  } else if (t.kind === 'deck') {
    for (let i = Math.min(4, t.count) - 1; i >= 0; i--) {
      const b = back(t.w, t.h);
      b.position.set(i * 3, -i * 3);
      c.addChild(b);
    }
    const n = text(`${t.count}`, 26, '#f8f1e3', ctx);
    n.anchor.set(0.5);
    n.position.set(t.w / 2, t.h / 2);
    c.addChild(n);
  } else if (t.kind === 'seat') {
    const colour = token(`--bgc-seat-${t.index % SEAT_SHAPES.length}`) || '#1f5fa8';
    c.addChild(new Graphics().roundRect(0, 0, t.w, t.h, 16).fill({ color: '#1b120c', alpha: 0.55 }).stroke({ width: t.active ? 4 : 2, color: t.active ? '#f0c060' : colour }));
    const fan = Math.min(t.cards, 6);
    for (let i = 0; i < fan; i++) {
      const b = back(34, 48);
      b.position.set(14 + i * 14, t.h - 60);
      c.addChild(b);
    }
    const name = text(t.name, 18, '#f8f1e3', ctx);
    name.position.set(14, 10);
    const score = text(`${t.score}`, 30, '#f0c060', ctx);
    score.anchor.set(1, 0);
    score.position.set(t.w - 14, 8);
    c.addChild(name, score);
  }
  return c;
}

export function draw(layer: Container, scene: TableScene, ctx: DrawContext): void {
  const felt = new FillGradient({
    type: 'radial',
    center: { x: 0.5, y: 0.45 },
    innerRadius: 0,
    outerCenter: { x: 0.5, y: 0.5 },
    outerRadius: 0.75,
    colorStops: [{ offset: 0, color: '#2f6b4f' }, { offset: 1, color: '#123526' }],
  });
  layer.addChild(new Graphics().roundRect(0, 0, scene.width, scene.height, 24).fill(ctx.tier === 'low' ? '#1f513b' : felt));
  layer.addChild(new Graphics().roundRect(10, 10, scene.width - 20, scene.height - 20, 18).stroke({ width: 2, color: '#d9b26a', alpha: 0.35 }));
  // The dragged card draws last, so it stays on top.
  const order = [...scene.items].sort((a, b) => Number(ctx.drag?.id === a.id) - Number(ctx.drag?.id === b.id));
  for (const t of order) layer.addChild(thing(t, ctx));
}
