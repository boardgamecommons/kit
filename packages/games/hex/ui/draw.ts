// Hex on the PixiJS stage: a slate board with glowing edge rails, glass stones and a lift on the chosen cell.
import { BlurFilter, Container, FillGradient, Graphics, Text } from 'pixi.js';
import { HC_MARK, token } from '@boardgamecommons/presentation';
import type { DrawContext } from '@boardgamecommons/presentation';
import { centre, COLS, R, seatColour, type HexScene } from './model.ts';

const hex = (g: Graphics, cx: number, cy: number, radius: number) =>
  g.poly(Array.from({ length: 6 }, (_, i) => {
    const a = ((60 * i - 90) * Math.PI) / 180;
    return { x: cx + radius * Math.cos(a), y: cy + radius * Math.sin(a) };
  }));

function stone(seat: 0 | 1, cx: number, cy: number, ctx: DrawContext, ghost = false): Container {
  const c = new Container();
  const colour = seatColour(seat);
  if (!ghost) {
    const shadow = new Graphics().circle(cx + 2, cy + 4, 15).fill({ color: 0x000000, alpha: 0.35 });
    if (ctx.tier === 'ultra') shadow.filters = [new BlurFilter({ strength: 3 })];
    c.addChild(shadow);
  }
  const g = new Graphics();
  if (seat === 0) g.circle(cx, cy, 15);
  else g.roundRect(cx - 14, cy - 14, 28, 28, 5);
  const fill = ctx.tier === 'low' ? colour : new FillGradient({ type: 'radial', center: { x: 0.35, y: 0.3 }, innerRadius: 0, outerCenter: { x: 0.5, y: 0.5 }, outerRadius: 0.7, colorStops: [{ offset: 0, color: '#ffffff' }, { offset: 0.35, color: colour }, { offset: 1, color: colour }] });
  g.fill(fill).stroke({ width: 2, color: '#0d0f12', alpha: 0.6 });
  g.alpha = ghost ? 0.55 : 1;
  // The shape inside the stone says the seat without colour.
  const mark = new Graphics();
  if (seat === 0) mark.circle(cx, cy, 6).stroke({ width: 2.5, color: '#ffffff' });
  else mark.rect(cx - 6, cy - 6, 12, 12).stroke({ width: 2.5, color: '#ffffff' });
  c.addChild(g, mark);
  return c;
}

export function draw(layer: Container, scene: HexScene, ctx: DrawContext): void {
  const n = scene.n;
  layer.addChild(new Graphics().roundRect(0, 0, scene.width, scene.height, 24).fill(ctx.tier === 'low' ? '#1c2026' : new FillGradient({ type: 'linear', start: { x: 0, y: 0 }, end: { x: 1, y: 1 }, colorStops: [{ offset: 0, color: '#2a3038' }, { offset: 1, color: '#14171b' }] })));

  // Edge rails: seat 0 joins top and bottom, seat 1 joins left and right.
  const [tl, tr, bl, br] = [centre(0, 0), centre(n - 1, 0), centre(0, n - 1), centre(n - 1, n - 1)];
  const rails = new Graphics();
  const half = (Math.sqrt(3) * R) / 2;
  rails.moveTo(tl[0] - 18, tl[1] - R - 11).lineTo(tr[0] + 18, tr[1] - R - 11).moveTo(bl[0] - 18, bl[1] + R + 11).lineTo(br[0] + 18, br[1] + R + 11).stroke({ width: 7, color: seatColour(0), cap: 'round' });
  rails.moveTo(tl[0] - half - 14, tl[1] - 12).lineTo(bl[0] - half - 14, bl[1] + 12).moveTo(tr[0] + half + 14, tr[1] - 12).lineTo(br[0] + half + 14, br[1] + 12).stroke({ width: 7, color: seatColour(1), cap: 'round' });
  if (ctx.tier === 'ultra') {
    const glow = rails.clone();
    glow.alpha = 0.6;
    glow.filters = [new BlurFilter({ strength: 8 })];
    layer.addChild(glow);
  }
  layer.addChild(rails);

  const labels = new Container();
  for (let i = 0; i < n; i++) {
    const [x, y] = centre(i, 0);
    const col = new Text({ text: COLS[i], style: { fontFamily: 'system-ui', fontSize: 13 * ctx.textScale, fill: '#c9d1db' } });
    col.anchor.set(0.5);
    col.position.set(x, y - R - 26);
    const [lx, ly] = centre(0, i);
    const row = new Text({ text: String(i + 1), style: { fontFamily: 'system-ui', fontSize: 13 * ctx.textScale, fill: '#c9d1db' } });
    row.anchor.set(0.5);
    row.position.set(lx - half - 34, ly);
    labels.addChild(col, row);
  }
  layer.addChild(labels);

  const board = new Graphics();
  for (const c of scene.items) {
    hex(board, c.cx, c.cy, R - 1).fill(c.selected ? '#4a4030' : c.legal ? '#3a424d' : '#2c323a').stroke({ width: 1.5, color: '#596372' });
  }
  layer.addChild(board);
  for (const c of scene.items) {
    if (c.selected && ctx.contrast) layer.addChild(hex(new Graphics(), c.cx, c.cy, R - 3).stroke({ width: 8, color: HC_MARK.halo }), hex(new Graphics(), c.cx, c.cy, R - 3).stroke({ width: 4, color: HC_MARK.chosen }));
    else if (c.selected) layer.addChild(hex(new Graphics(), c.cx, c.cy, R - 2).stroke({ width: 3, color: '#f0c060' }));
    if (c.owner !== null) layer.addChild(stone(c.owner, c.cx, c.cy, ctx));
    else if (c.preview !== null) layer.addChild(stone(c.preview, c.cx, c.cy, ctx, true));
    else if (c.legal && ctx.contrast) layer.addChild(new Graphics().circle(c.cx, c.cy, 5).fill(HC_MARK.legal).stroke({ width: 2.5, color: HC_MARK.halo }));
    else if (c.legal) layer.addChild(new Graphics().circle(c.cx, c.cy, 3).fill({ color: '#9fd8b0', alpha: 0.7 }));
  }
}
