// Draw it once. A game paints its board and its pieces with the browser's own 2D canvas calls, and the Kit uses that painting on both
// renderers: as textures the PixiJS stage lights, moves and throws effects over, and straight onto a 2D canvas for
// Compatibility. No PixiJS here: this is in every game's first download.
import { image } from './images.ts';
import { materialTile, surfaceColour, type Material, type Surface } from './materials.ts';
import { pieceId, type Pose } from './motion.ts';
import type { Item, Scene } from './scene.ts';

export type G = CanvasRenderingContext2D;

/** What a painter may ask about the player's display. */
export interface Paint {
  /** High Contrast is on: solid fills and strong outlines, no grain, gloss or glow. */
  contrast: boolean;
  /** The device is in dark mode. */
  dark: boolean;
  /** Root text size over 16 px. Printed words should follow it. */
  textScale: number;
  /** A fill of felt, wood, stone and so on. In High Contrast it is the flat colour. */
  material(m: Material, tint?: string): CanvasPattern | string;
  /** Device pixels in one unit. Canvas shadow blurs and offsets ignore scaling, so multiply them by this. */
  scale: number;
  /** A picture from assets/, or null until it arrives (the piece is painted again then). */
  image(src: string): HTMLImageElement | null;
}

export type Spot = string | { x: number; y: number };

/** One-shot effects, in scene units. Decoration plays only with motion on, out of High Contrast and above the Low tier. */
export interface Fx {
  /** Sparks thrown out from a place. */
  burst(at: Spot, o?: { colour?: string; count?: number; reach?: number }): void;
  /** One ring spreading from a place. */
  ring(at: Spot, o?: { colour?: string; radius?: number }): void;
  /** A few words that rise and fade, such as "+4". */
  rise(at: Spot, words: string, o?: { colour?: string; size?: number }): void;
  /** A light that runs through places in order and stays lit, such as a winning chain. It shows on every renderer. */
  trace(path: Spot[], o?: { colour?: string; width?: number }): void;
}

/** A game's look. The item passed to `piece`, `height` and `cut` is one of the Scene's own items. */
export interface TableArt<S extends Scene> {
  /** The table under everything, edge to edge. */
  surface?: Surface;
  /** Everything that never moves: the board, rails, printed marks. Painted again only when `boardKey` changes. */
  board?(g: G, scene: S, p: Paint): void;
  boardKey?(scene: S): string;
  /** One piece, painted from (0, 0) to (item.w, item.h). It may spill up to 10 units over its edges. */
  piece(g: G, item: S['items'][number], p: Paint): void;
  /** Painted over a piece that may be played while the pointer or keyboard focus is on it: a preview of what playing it would do. */
  pointed?(g: G, item: S['items'][number], p: Paint): void;
  /** What makes two pieces look the same. The default compares every field except place, wording and what a tap does; give one when
   * your items carry other facts that never show, such as a cell's coordinates. */
  look?(item: S['items'][number]): string;
  /** How thick a piece is: 0 is printed on the table (no shadow, no landing), 1 a card, 3 a chunky stone. Default 1. */
  height?(item: S['items'][number]): number;
  /** True for a piece that is not a rounded box, such as a round stone or a figure: its shadow takes the outline of its painting. */
  cut?(item: S['items'][number]): boolean;
  /** Celebrate what changed between two frames. */
  moments?(next: S, prev: S, fx: Fx): void;
}

/** Room round a piece's painting for outlines and overhang. */
export const SPILL = 10;
/** Room round a cut piece's shadow for its blur. */
export const HAZE = 26;

const QUIET = new Set(['x', 'y', 'id', 'piece', 'from', 'to', 'raise', 'label', 'move', 'moveIndex', 'select', 'data', 'dropTarget', 'draggable']);
/** Everything about an item that can change its painting. Pieces that look alike share one, so 60 stones cost two textures. */
export const lookOf = (i: Item): string => JSON.stringify(i, (k, v) => (QUIET.has(k) ? undefined : v));

export function makePaint(contrast: boolean, scale: number, repaint: () => void): Paint {
  let g: G | null = null;
  return {
    contrast,
    scale,
    dark: matchMedia('(prefers-color-scheme: dark)').matches,
    textScale: parseFloat(getComputedStyle(document.documentElement).fontSize) / 16,
    material(material, tint) {
      const s = { material, tint };
      if (contrast) return surfaceColour(s);
      g ??= document.createElement('canvas').getContext('2d')!;
      return g.createPattern(materialTile(s), 'repeat')!;
    },
    image: (src) => image(src, repaint),
  };
}

/** Paintings of pieces at one pixel scale, kept by look. */
export class Paintings<S extends Scene> {
  private kept = new Map<string, HTMLCanvasElement>();
  private casts = new Map<string, HTMLCanvasElement>();
  readonly art: TableArt<S>;
  readonly paint: Paint;
  readonly pixels: number;
  constructor(art: TableArt<S>, paint: Paint, pixels: number) {
    this.art = art;
    this.paint = paint;
    this.pixels = pixels;
  }
  piece(item: Item, look: string, pointed: boolean): HTMLCanvasElement {
    let c = this.kept.get(look);
    if (!c) this.kept.set(look, (c = this.canvas(item.w + SPILL * 2, item.h + SPILL * 2, (g) => {
      g.translate(SPILL, SPILL);
      this.art.piece(g, item as S['items'][number], this.paint);
      if (pointed) this.art.pointed?.(g, item as S['items'][number], this.paint);
    })));
    return c;
  }
  /** The blurred outline of a cut piece, HAZE units larger than the piece on every side. */
  cast(item: Item, look: string, pointed: boolean): HTMLCanvasElement {
    let c = this.casts.get(look);
    if (c) return c;
    const art = this.piece(item, look, pointed);
    const k = this.pixels / 2;
    const [w, h] = [Math.ceil((item.w + HAZE * 2) * k), Math.ceil((item.h + HAZE * 2) * k)];
    c = document.createElement('canvas');
    [c.width, c.height] = [w, h];
    const g = c.getContext('2d')!;
    // Drawn off the canvas, so only the shadow lands on it.
    [g.shadowColor, g.shadowBlur, g.shadowOffsetX] = ['#000', Math.min(HAZE * 0.8, 6 + Math.min(item.w, item.h) * 0.1) * k, w * 2];
    const pad = (HAZE - SPILL) * k;
    g.drawImage(art, pad - w * 2, pad, w - pad * 2, h - pad * 2);
    this.casts.set(look, c);
    return c;
  }
  /** The key of a pose's painting. */
  look(p: Pose): string {
    const look = this.art.look?.(p.item as S['items'][number]) ?? lookOf(p.item);
    return p.pointed && this.art.pointed ? `>${look}` : look;
  }
  board(scene: S): HTMLCanvasElement {
    return this.canvas(scene.width, scene.height, (g) => this.art.board?.(g, scene, this.paint));
  }
  /** Lets go of looks no piece has any more. */
  keep(looks: Set<string>, dropped?: (look: string) => void): void {
    for (const k of this.kept.keys()) if (!looks.has(k)) this.kept.delete(k), this.casts.delete(k), dropped?.(k);
  }
  private canvas(w: number, h: number, draw: (g: G) => void): HTMLCanvasElement {
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.ceil(w * this.pixels));
    c.height = Math.max(1, Math.ceil(h * this.pixels));
    const g = c.getContext('2d')!;
    g.scale(this.pixels, this.pixels);
    draw(g);
    return c;
  }
}

let blurred: HTMLCanvasElement | null = null;
/** One soft square shadow, blurred once. Renderers stretch its middle, so a shadow costs a sprite and not a blur pass. */
export const SHADOW = { size: 96, slice: 44 };
export function softShadow(): HTMLCanvasElement {
  if (blurred) return blurred;
  const c = document.createElement('canvas');
  c.width = c.height = SHADOW.size;
  const g = c.getContext('2d')!;
  // Safari has no canvas filter, so the blur is a shadow cast by a square drawn off the canvas.
  g.shadowColor = '#000';
  g.shadowBlur = 16;
  g.shadowOffsetX = 300;
  g.beginPath();
  g.roundRect(-300 + 20, 20, 56, 56, 14);
  g.fill();
  return (blurred = c);
}

export const motionOff = (): boolean => document.documentElement.dataset.motion === 'off' || matchMedia('(prefers-reduced-motion: reduce)').matches;
export const motionSpeed = (): number => (document.documentElement.dataset.motion === '2x' ? 2 : 1);

/** Where a Spot is in a scene. */
export function spotIn(scene: Scene, at: Spot): { x: number; y: number } | null {
  if (typeof at !== 'string') return at;
  const i = scene.items.find((i) => i.id === at || pieceId(i) === at);
  return i ? { x: i.x + i.w / 2, y: i.y + i.h / 2 } : null;
}
