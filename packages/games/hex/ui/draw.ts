// Hex on the PixiJS stage: a theme-paired board with edge rails, shape markers, stones and a lift on the chosen cell.
import { BlurFilter, Container, FillGradient, Graphics, Text } from 'pixi.js';
import { HC_MARK } from '@boardgamecommons/presentation';
import type { DrawContext } from '@boardgamecommons/presentation';
import { boardPalette, centre, COLS, R, railGeometry, type BoardPalette, type HexScene } from './model.ts';

const hex = (g: Graphics, cx: number, cy: number, radius: number) =>
  g.poly(Array.from({ length: 6 }, (_, i) => {
    const a = ((60 * i - 90) * Math.PI) / 180;
    return { x: cx + radius * Math.cos(a), y: cy + radius * Math.sin(a) };
  }));

function stone(seat: 0 | 1, cx: number, cy: number, ctx: DrawContext, palette: BoardPalette, ghost = false): Container {
  const c = new Container();
  const colour = palette.seat[seat];
  const markInk = palette.stoneMark[seat];
  if (!ghost && !ctx.contrast) {
    const shadow = new Graphics().circle(cx + 2, cy + 4, 15).fill({ color: 0x000000, alpha: palette.dark ? 0.35 : 0.2 });
    if (ctx.tier === 'ultra') shadow.filters = [new BlurFilter({ strength: 3 })];
    c.addChild(shadow);
  }
  const g = new Graphics();
  if (seat === 0) g.circle(cx, cy, 15);
  else g.roundRect(cx - 14, cy - 14, 28, 28, 5);
  const fill = ctx.tier === 'low' || ctx.contrast ? colour : new FillGradient({ type: 'radial', center: { x: 0.35, y: 0.3 }, innerRadius: 0, outerCenter: { x: 0.5, y: 0.5 }, outerRadius: 0.7, colorStops: [{ offset: 0, color: '#ffffff' }, { offset: 0.35, color: colour }, { offset: 1, color: colour }] });
  g.fill(fill).stroke({ width: 2, color: palette.stoneStroke, alpha: ctx.contrast ? 1 : 0.6 });
  g.alpha = ghost ? 0.55 : 1;
  // The shape inside the stone says the seat without colour.
  const mark = new Graphics();
  if (seat === 0) mark.circle(cx, cy, 6).stroke({ width: 2.5, color: markInk });
  else mark.rect(cx - 6, cy - 6, 12, 12).stroke({ width: 2.5, color: markInk });
  c.addChild(g, mark);
  return c;
}

export function draw(layer: Container, scene: HexScene, ctx: DrawContext): void {
  const n = scene.n;
  const palette = boardPalette(undefined, ctx.contrast);
  const boardFill =
    ctx.tier === 'low' || palette.highContrast
      ? palette.board
      : new FillGradient({ type: 'linear', start: { x: 0, y: 0 }, end: { x: 1, y: 1 }, colorStops: [{ offset: 0, color: palette.boardStart }, { offset: 1, color: palette.boardEnd }] });
  layer.addChild(new Graphics().roundRect(0, 0, scene.width, scene.height, 24).fill(boardFill));

  // Edge rails: seat 0 joins top and bottom (circles), seat 1 joins left and right (squares).
  const half = (Math.sqrt(3) * R) / 2;
  const { rails: railSegs, markers: railMarks } = railGeometry(n);
  const rails = new Graphics({ label: 'hex-rails' });
  for (const r of railSegs) {
    rails.moveTo(r.x1, r.y1).lineTo(r.x2, r.y2).stroke({ width: 7, color: palette.seat[r.seat], cap: 'round' });
  }
  if (ctx.tier === 'ultra' && !ctx.contrast) {
    const glow = rails.clone();
    glow.alpha = palette.dark ? 0.6 : 0.35;
    glow.filters = [new BlurFilter({ strength: 8 })];
    layer.addChild(glow);
  }
  layer.addChild(rails);

  const railMarkers = new Container({ label: 'hex-rail-markers' });
  for (const m of railMarks) {
    const g = new Graphics({ label: `rail-marker:${m.edge}:${m.shape}` });
    if (m.shape === 'circle') g.circle(m.x, m.y, 7).fill(palette.board).stroke({ width: 2.8, color: palette.seat[0] });
    else g.rect(m.x - 6.5, m.y - 6.5, 13, 13).fill(palette.board).stroke({ width: 2.8, color: palette.seat[1] });
    railMarkers.addChild(g);
  }
  layer.addChild(railMarkers);

  const labels = new Container();
  for (let i = 0; i < n; i++) {
    const [x, y] = centre(i, 0);
    const col = new Text({ text: COLS[i], style: { fontFamily: 'system-ui', fontSize: 13 * ctx.textScale, fill: palette.label } });
    col.anchor.set(0.5);
    col.position.set(x, y - R - 26);
    const [lx, ly] = centre(0, i);
    const row = new Text({ text: String(i + 1), style: { fontFamily: 'system-ui', fontSize: 13 * ctx.textScale, fill: palette.label } });
    row.anchor.set(0.5);
    row.position.set(lx - half - 34, ly);
    labels.addChild(col, row);
  }
  layer.addChild(labels);

  const board = new Graphics();
  for (const c of scene.items) {
    hex(board, c.cx, c.cy, R - 1).fill(c.selected ? palette.cellSelected : c.legal ? palette.cellLegal : palette.cell).stroke({ width: 1.5, color: palette.cellStroke });
  }
  layer.addChild(board);
  for (const c of scene.items) {
    if (c.selected && ctx.contrast) layer.addChild(hex(new Graphics(), c.cx, c.cy, R - 3).stroke({ width: 8, color: HC_MARK.halo }), hex(new Graphics(), c.cx, c.cy, R - 3).stroke({ width: 4, color: HC_MARK.chosen }));
    else if (c.selected) layer.addChild(hex(new Graphics(), c.cx, c.cy, R - 2).stroke({ width: 3, color: palette.cellSelectedStroke }));
    if (c.owner !== null) layer.addChild(stone(c.owner, c.cx, c.cy, ctx, palette));
    else if (c.preview !== null) layer.addChild(stone(c.preview, c.cx, c.cy, ctx, palette, true));
    else if (c.legal && ctx.contrast) layer.addChild(new Graphics().circle(c.cx, c.cy, 5).fill(HC_MARK.legal).stroke({ width: 2.5, color: HC_MARK.halo }));
    else if (c.legal) layer.addChild(new Graphics().circle(c.cx, c.cy, 3.5).fill(palette.legalDot));
  }
}
