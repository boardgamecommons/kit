// The hand: the one piece a finger or a mouse has picked up, and where it is in the air. Close to a place it may go, a piece is pulled in,
// so a small space is easy to hit. A card instead hangs from the finger and swings, and a flick throws it. Pure arithmetic in scene units,
// with no drawing and no clock, so every renderer shows the same hand and node can test it.
import type { Moment } from './pulses.ts';
import { LIFT, type Item, type Scene } from './scene.ts';

/** Where the held piece is, as a distance from where its item lies. */
export interface Held {
  id: string;
  dx: number;
  dy: number;
  tilt?: number;
  /** Its size against the item's own. */
  scale?: number;
  up?: number;
  /** How fast it is carried, in scene units a second. Let go, a card keeps it. */
  vx?: number;
  vy?: number;
  /** It has been put down here, by its middle, and waits for the rules' answer. */
  down?: { x: number; y: number };
}
export type Drag = Held | null;

/** Pieces smaller than this, in CSS px, ride above a finger instead of under it. */
const FINGERTIP = 76;
/** Between a finger and the piece above it, in CSS px. */
const CLEAR = 34;
/** How much larger a piece under a fingertip's size is drawn in the hand. */
const BIG = 1.45;
/** How much of the way a place pulls a piece in. */
const PULL = { snap: 0.86, swing: 0.12 };
/** The speed of a flick, in CSS px a second, and for how many seconds of that speed it carries. */
const FLICK = 350;
const CARRY = 0.25;
/** Only the last moment before letting go says how fast a piece was thrown. */
const TRAIL = 90;

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const inside = (b: Item, x: number, y: number) => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h;
const middle = (b: { x: number; y: number; w: number; h: number }) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });

/** The places an item may be dropped on. */
export const targetsOf = (scene: Scene, item: Item): Item[] => scene.items.filter((t) => t.dropTarget && t.id !== item.id && (!item.onto || item.onto.includes(t.id)));

/** A drag from an empty place brought `item` there from somewhere else: nobody took hold of a piece, so it aims, as a tap does. */
export const onlyAims = (item: Item, brought?: Item): boolean => {
  const { x, y } = middle(item);
  return !!brought?.dropTarget && !inside(brought, x, y);
};

/** A piece the rules would refuse now: it lifts, but no place takes it. */
export const refusedNow = (item: Item): boolean => item.move !== undefined && item.moveIndex === undefined && item.select === undefined;

/** An area takes a piece anywhere inside it; a place is about the piece's own size and takes it when it is near. */
const isArea = (t: Item, item: Item) => t.rest !== undefined || t.w > item.w * 1.6 || t.h > item.h * 1.6;

/** Where a piece lies once it is dropped on `t`, by its middle. */
export const restOn = (t: Item): { x: number; y: number; tilt: number } => ({ ...middle(t.rest ? { ...t, ...t.rest } : t), tilt: t.rest?.tilt ?? 0 });

export interface Grip {
  /** The finger, and where it first touched, in scene units. */
  x: number;
  y: number;
  fromX: number;
  fromY: number;
  touch: boolean;
  /** CSS px in one scene unit. */
  unit: number;
  /** No swing or travel: the piece only follows. */
  still: boolean;
  /** The item the finger came down on, when that brought this one. */
  brought?: Item;
}

interface Grasp extends Grip {
  item: Item;
  /** From the piece's middle to the finger. */
  gx: number;
  gy: number;
  small: boolean;
  age: number;
  /** The piece's middle. */
  px: number;
  py: number;
  vx: number;
  vy: number;
  tilt: number;
  spin: number;
  up: number;
  scale: number;
  pull: number;
  trail: { t: number; x: number; y: number }[];
}

export class Hand {
  private grasp: Grasp | null = null;
  private put: Held | null = null;
  /** Where the last piece was let go. */
  private left: Held | null = null;
  private shown: Held | null = null;
  private place: Item | null = null;
  private heard = new Set<() => void>();
  /** Hears each moment, for its sound and vibration. */
  onMoment: (m: Moment, item: Item) => void = () => {};

  /** The held piece, or the one just put down. The same object until something changes. */
  now = (): Held | null => this.shown;
  /** The item in the hand. */
  get item(): Item | null {
    return this.grasp?.item ?? null;
  }
  /** The place letting go would drop it on. */
  get over(): Item | null {
    return this.place;
  }
  listen = (f: () => void): (() => void) => {
    this.heard.add(f);
    return () => void this.heard.delete(f);
  };

  private tell(): void {
    const g = this.grasp;
    if (g) {
      const at = middle(g.item);
      this.shown = { id: g.item.id, dx: g.px - at.x, dy: g.py - at.y, tilt: g.tilt, scale: g.scale, up: g.up, vx: g.vx, vy: g.vy };
    } else this.shown = this.put;
    for (const f of this.heard) f();
  }

  lift(item: Item, grip: Grip): void {
    const at = middle(item);
    const up = item.selected ? (item.raise ?? LIFT) : 0;
    const small = grip.touch && Math.max(item.w, item.h) * grip.unit < FINGERTIP;
    const loose = small || grip.brought;
    this.put = null;
    this.place = null;
    // Taken by the point that was touched, not by where the finger had slid to when it became a drag.
    this.grasp = { ...grip, item, small, gx: loose ? 0 : grip.fromX - at.x, gy: loose ? 0 : grip.fromY - at.y + up, age: 0, px: at.x, py: at.y, vx: 0, vy: 0, tilt: item.tilt ?? 0, spin: 0, up, scale: 1, pull: 0, trail: [] };
    this.onMoment('lift', item);
    this.tell();
  }

  /** The finger moved. `t` is the event's own time, in milliseconds. */
  move(x: number, y: number, t: number): void {
    const g = this.grasp;
    if (!g) return;
    [g.x, g.y] = [x, y];
    g.trail.push({ t, x, y });
    while (g.trail.length > 2 && g.trail[0].t < t - TRAIL) g.trail.shift();
  }

  /** The table changed while a piece was in the air. False when that piece can no longer be held. */
  sync(scene: Scene): boolean {
    const g = this.grasp;
    if (!g) return true;
    const item = scene.items.find((i) => i.id === g.item.id);
    if (!item?.draggable) return this.drop(), false;
    g.item = item;
    this.place = (this.place && targetsOf(scene, item).find((t) => t.id === this.place!.id)) ?? null;
    return true;
  }

  /** One moment in the air. */
  step(ms: number, scene: Scene): void {
    for (let left = clamp(ms, 0, 50); left > 0 && this.grasp; left -= 8) this.carry(this.grasp, Math.min(left, 8) / 1000, scene);
    this.tell();
  }

  private carry(g: Grasp, dt: number, scene: Scene): void {
    const ease = (tau: number) => (g.still ? 1 : 1 - Math.exp(-dt / tau));
    const { item, unit } = g;
    const swing = item.swing === true;
    g.age += dt;
    const rise = g.still ? 1 : clamp(g.age / 0.12, 0, 1);
    // Its size in the hand, whatever size it is drawn at now: if this followed the drawing, shrinking into a place would move it off again.
    const tall = item.h * (g.small ? BIG : 1);
    const clear = g.small ? tall / 2 + CLEAR / unit : g.touch ? (swing ? 10 / unit : tall * 0.28) : 0;
    const keep = swing ? 1 : 1 - rise;
    const a = (g.tilt * Math.PI) / 180;
    const [gx, gy] = [g.gx * keep, g.gy * keep];
    const free = { x: g.x - (gx * Math.cos(a) - gy * Math.sin(a)), y: g.y - clear * rise - (gx * Math.sin(a) + gy * Math.cos(a)) };
    this.seek(g, scene, free.x, free.y);
    const t = this.place;
    const rest = t && (t.rest || !isArea(t, item)) ? restOn(t) : null;
    const strength = rest ? (swing ? PULL.swing : PULL.snap) * (isArea(t!, item) ? clamp(1.7 - Math.hypot(free.x - rest.x, free.y - rest.y) / item.w, 0, 1) : 1) : 0;
    g.pull += (strength - g.pull) * ease(0.04);
    const goal = rest ? { x: free.x + (rest.x - free.x) * g.pull, y: free.y + (rest.y - free.y) * g.pull } : free;
    // A piece that was not under the finger flies to it. After that it never lags, except to hop from one place into the next.
    const catchUp = g.age < 0.16 ? ease(0.03) : rest && !swing ? ease(0.022) : 1;
    const [wasX, wasY] = [g.px, g.py];
    g.px += (goal.x - g.px) * catchUp;
    g.py += (goal.y - g.py) * catchUp;
    const [vx, vy] = [(g.px - wasX) / dt, (g.py - wasY) / dt];
    if (swing && !g.still) {
      // It hangs from the fingertip: moving the finger turns it about the point it was taken by.
      const [rx, ry] = g.small ? [0, tall / 2] : [g.gx, g.gy];
      const [ax, ay] = [(vx - g.vx) / dt, (vy - g.vy) / dt];
      const twist = (rx * (ay * 0.5 + vy * 7) - ry * (ax * 0.5 + vx * 7)) / (item.w * item.w);
      g.spin += (clamp(twist * 26, -9000, 9000) + clamp(vx * 0.4, -900, 900) - g.tilt * 190 - g.spin * 15) * dt;
      g.tilt = clamp(g.tilt + g.spin * dt, -32, 32);
    } else g.tilt += ((rest && g.pull > 0.4 ? rest.tilt : 0) - g.tilt) * ease(0.05);
    const k = ease(0.03);
    [g.vx, g.vy] = [g.vx + (vx - g.vx) * k, g.vy + (vy - g.vy) * k];
    const near = rest !== null && !swing && g.pull > 0.5;
    g.up += ((near ? 7 : 20) - g.up) * ease(0.05);
    const fit = near && !isArea(t!, item) ? Math.min(1, t!.w / item.w) * 1.04 : g.small ? BIG : 1.06;
    g.scale += (fit - g.scale) * ease(0.05);
  }

  private seek(g: Grasp, scene: Scene, x: number, y: number): void {
    let [best, near]: [Item | null, number] = [null, Infinity];
    if (!refusedNow(g.item))
      for (const t of targetsOf(scene, g.item)) {
        if (isArea(t, g.item)) {
          if (!inside(t, x, y)) continue;
          best = t;
          break;
        }
        const at = middle(t);
        // A place holds on a little, so a shaky finger on a border does not flicker between two.
        const d = Math.hypot(at.x - x, at.y - y) * (t.id === this.place?.id ? 0.82 : 1);
        if (d < near && d < Math.max(t.w, t.h) * 0.95) [best, near] = [t, d];
      }
    if (best?.id === this.place?.id) return;
    this.place = best;
    if (best && isArea(best, g.item) && !best.rest) return;
    if (best) this.onMoment('tick', g.item);
  }

  /** Lets go. Returns the place the piece went to, or null when it goes home. `t` is the event's own time. */
  release(t: number, scene: Scene): { item: Item; target: Item | null; refused: boolean; brought?: Item } | null {
    const g = this.grasp;
    if (!g) return null;
    const { item, unit } = g;
    let target = this.place;
    const [a, z] = [g.trail[0], g.trail.at(-1)];
    if (!target && item.swing && a && z && t - z.t < 60) {
      const span = Math.max(8, z.t - a.t) / 1000;
      const [vx, vy] = [(z.x - a.x) / span, (z.y - a.y) / span];
      if (Math.hypot(vx, vy) * unit > FLICK && !refusedNow(item)) target = targetsOf(scene, item).find((p) => inside(p, g.px + vx * CARRY, g.py + vy * CARRY)) ?? null;
    }
    // A piece the rules refuse says so only when it was really offered to a place.
    const refused = refusedNow(item) && targetsOf(scene, item).some((p) => inside(p, g.px, g.py));
    if (refused) this.onMoment('refuse', item);
    this.drop();
    return { item, target, refused, brought: g.brought };
  }

  /** The piece lies on `target` until `clear`. Returns how far it has to go. */
  lay(item: Item, target: Item): number {
    const from = this.left;
    const [at, to] = [middle(item), restOn(target)];
    this.put = { id: item.id, dx: to.x - at.x, dy: to.y - at.y, tilt: to.tilt, vx: from?.vx, vy: from?.vy, down: { x: to.x, y: to.y } };
    this.tell();
    return from ? Math.hypot(from.dx - this.put.dx, from.dy - this.put.dy) : 0;
  }

  /** Puts the held piece back where it came from. */
  drop(): void {
    if (!this.grasp) return;
    this.left = this.shown;
    this.grasp = null;
    this.place = null;
    this.tell();
  }

  /** The rules have answered: the piece is wherever the Scene says. */
  clear(): void {
    if (!this.put) return;
    this.put = null;
    this.tell();
  }
}
