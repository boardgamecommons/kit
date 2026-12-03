// Terraces on the PixiJS stage: sunlit stone terraces, planted tiles with their motif, and lit legal squares
// that show what a placement would score.
import { BlurFilter, Container, FillGradient, Graphics, Text } from 'pixi.js';
import type { DrawContext } from '@boardgamecommons/presentation';
import { HC_MARK } from '@boardgamecommons/presentation';
import { KIND_COLOUR, type GardenScene, type Thing, type TileKind } from './model.ts';

/** The kind's motif, drawn into a w-by-h box at (x, y). */
export function motif(g: Graphics, kind: TileKind, x: number, y: number, w: number, colour = '#fdf8ec'): Graphics {
  const cx = x + w / 2;
  const cy = y + w / 2;
  const u = w / 24;
  if (kind === 'herb') g.ellipse(cx - 3.5 * u, cy - 2 * u, 3.5 * u, 6 * u).ellipse(cx + 3.5 * u, cy - 3 * u, 3.5 * u, 6 * u).fill(colour).rect(cx - u, cy, 2 * u, 8 * u).fill(colour);
  else if (kind === 'bloom') {
    for (const [dx, dy] of [[0, -1], [1, 0], [0, 1], [-1, 0]]) g.circle(cx + dx * 4 * u, cy + dy * 4 * u, 3.6 * u);
    g.fill(colour).circle(cx, cy, 2.2 * u).fill('#f0c060');
  } else if (kind === 'vine') g.poly([cx, cy - 9 * u, cx + 9 * u, cy, cx, cy + 9 * u, cx - 9 * u, cy]).stroke({ width: 2.2 * u, color: colour }).poly([cx, cy - 4.5 * u, cx + 4.5 * u, cy, cx, cy + 4.5 * u, cx - 4.5 * u, cy]).fill(colour);
  else g.moveTo(cx, cy - 9 * u).bezierCurveTo(cx + 6 * u, cy - 2 * u, cx + 6 * u, cy + 7 * u, cx, cy + 7 * u).bezierCurveTo(cx - 6 * u, cy + 7 * u, cx - 6 * u, cy - 2 * u, cx, cy - 9 * u).fill(colour);
  return g;
}

function thing(t: Thing, ctx: DrawContext): Container {
  const c = new Container();
  const g = new Graphics();
  c.addChild(g);
  if (t.kind === 'cell') {
    const pad = 3;
    g.roundRect(t.x + pad, t.y + pad, t.w - 2 * pad, t.h - 2 * pad, 8).fill(t.tile ? KIND_COLOUR[t.tile] : t.legal ? '#d9cba8' : '#c4b48f');
    if (t.tile) motif(g, t.tile, t.x + t.w * 0.2, t.y + t.h * 0.2, t.w * 0.6);
    if (t.ghost) {
      g.roundRect(t.x + pad, t.y + pad, t.w - 2 * pad, t.h - 2 * pad, 8).fill({ color: KIND_COLOUR[t.ghost], alpha: 0.55 });
      motif(g, t.ghost, t.x + t.w * 0.25, t.y + t.h * 0.15, t.w * 0.5);
    }
    const box = () => g.roundRect(t.x + pad + 2, t.y + pad + 2, t.w - 2 * pad - 4, t.h - 2 * pad - 4, 7);
    if (ctx.contrast && (t.legal || t.selected)) {
      box().stroke({ width: 8, color: HC_MARK.halo });
      box().stroke({ width: 4, color: t.selected ? HC_MARK.chosen : HC_MARK.legal });
    }
    else if (t.legal || t.selected) g.roundRect(t.x + pad, t.y + pad, t.w - 2 * pad, t.h - 2 * pad, 8).stroke({ width: t.selected ? 4 : 2, color: t.selected ? '#f0c060' : '#2f6b2a' });
    if (t.points !== null) {
      const label = new Text({ text: `+${t.points}`, style: { fontFamily: 'system-ui', fontWeight: 'bold', fontSize: 0.24 * t.w * Math.min(ctx.textScale, 1.4), fill: t.ghost ? '#fdf8ec' : '#24461f' } });
      label.anchor.set(0.5, 1);
      label.position.set(t.x + t.w / 2, t.y + t.h - 6);
      c.addChild(label);
    }
  } else {
    const lift = t.chosen ? 6 : 0;
    const shadow = new Graphics().roundRect(t.x + 3, t.y + 6, t.w, t.h, 14).fill({ color: 0x000000, alpha: 0.3 });
    if (ctx.tier === 'ultra') shadow.filters = [new BlurFilter({ strength: 5 })];
    c.addChildAt(shadow, 0);
    g.roundRect(t.x, t.y - lift, t.w, t.h, 14).fill(KIND_COLOUR[t.tile]).stroke({ width: t.chosen ? 5 : 2, color: t.chosen ? '#f0c060' : '#fdf8ec' });
    motif(g, t.tile, t.x + t.w * 0.2, t.y + t.h * 0.12 - lift, t.w * 0.6);
  }
  return c;
}

export function draw(layer: Container, scene: GardenScene, ctx: DrawContext): void {
  const sky = ctx.tier === 'low' ? '#e7dcc0' : new FillGradient({ type: 'linear', start: { x: 0, y: 0 }, end: { x: 0, y: 1 }, colorStops: [{ offset: 0, color: '#f3e8c8' }, { offset: 1, color: '#b9a77c' }] });
  layer.addChild(new Graphics().roundRect(0, 0, scene.width, scene.height, 24).fill(sky));
  const cells = scene.items.filter((t) => t.kind === 'cell');
  const [a, b] = [cells[0], cells[cells.length - 1]];
  // The terrace wall under the board.
  layer.addChild(new Graphics().roundRect(a.x - 10, a.y - 10, b.x + b.w - a.x + 20, b.y + b.h - a.y + 20, 16).fill('#8a7a5a').stroke({ width: 3, color: '#5f513a' }));
  for (const t of scene.items) layer.addChild(thing(t, ctx));
}
