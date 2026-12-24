// The motion engine: compares one Scene with the next and moves the pieces between them. One actor stands for one physical
// piece (Item.piece, or its id). A piece whose place changed travels; a new one is dealt in from Item.from, or set down; one
// that left goes to Item.to, or is lifted away; one whose Item.side changed turns over; a die whose Item.rolled changed tumbles; one with
// an Item.track follows it. Pure logic with no drawing, so the
// PixiJS stage and the Compatibility renderer show the same motion and node can test it.
import type { Drag } from './hand.ts';
import { hop, rollOf, SPIN, tumbling, type Roll } from './roll.ts';
import { along, LIFT, type Item, type Scene, type Track } from './scene.ts';
import { QUAKE_MS, jolt, type Quake } from './shake.ts';

/** What a renderer draws for one piece, now. Positions are piece centres, in scene units. */
export interface Pose {
  id: string;
  /** The item whose face is showing: on a turning piece, the old side until half way. */
  item: Item;
  x: number;
  y: number;
  scale: number;
  /** Degrees turned on the table. */
  tilt: number;
  /** 1 face on, 0 edge on. */
  turn: number;
  /** How far above its resting place it is. */
  up: number;
  alpha: number;
  z: number;
  /** The pointer or keyboard focus is on it, and it may be played. */
  pointed: boolean;
  /** On a tumbling die, which shows two sides at once. */
  edge?: {
    /** How much of the lamp this side has turned away from, 0 to 1. */
    shade: number;
    /** The shadow of the whole die, thrown by one of its sides: how wide it is beside the piece, and how far its middle is from this side's. */
    shadow: { wide: number; off: number } | null;
  };
}

interface Journey { x: number; y: number; tilt: number; scale: number; alpha: number; age: number; wait: number; ms: number; arc: number }
interface Actor extends Pose {
  next: Item;
  toX: number;
  toY: number;
  toTilt: number;
  lift: number;
  liftTo: number;
  journey: Journey | null;
  turning: number | null;
  rolling: Roll | null;
  /** The track it is on, and the last one it was given. */
  sliding: { track: Track; age: number } | null;
  tracked: string;
  leaving: boolean;
  /** How far up the pile being chosen puts it. */
  top: number;
  /** Printed on the table: a shake leaves it alone. */
  printed: boolean;
}

export interface SyncOptions {
  /** False under reduced motion and Instant: pieces are simply where they belong. */
  move: boolean;
  drag: Drag;
  hover: string | null;
  /** 0 for something printed on the table, which appears in place and is never set down. */
  height(item: Item): number;
}

export const TRAVEL = 380;
export const TURN = 320;
const DEAL_GAP = 38;

const out = (t: number) => 1 - (1 - t) ** 3;
const smooth = (t: number) => t * t * (3 - 2 * t);
/** Runs a little past the end and comes back, like a card put down. */
export const settle = (t: number) => 1 + 2.2 * (t - 1) ** 3 + 1.2 * (t - 1) ** 2;
const clamp = (t: number) => Math.max(0, Math.min(1, t));

export const pieceId = (i: Item): string => i.piece ?? i.id;
const centre = (i: Item) => ({ x: i.x + i.w / 2, y: i.y + i.h / 2 });

/** A tumbling die shows two sides at once: the one going under and the one coming up, each as wide as it looks from above. */
function rolled(a: Actor, r: Roll): Pose[] {
  const t = tumbling(r);
  const [tilt, up] = [a.tilt + t.spin * SPIN, a.up + hop(t.p)];
  const [cos, sin] = [Math.cos(t.turn), Math.sin(t.turn)];
  const [dx, dy] = [Math.cos((tilt * Math.PI) / 180), Math.sin((tilt * Math.PI) / 180)];
  const half = (a.next.w * a.scale * (1 + up / 420)) / 2;
  // A piece is drawn lifted along its own upright. This one is turning, so its middle moves to keep it straight above its place.
  const [x, y] = [a.x - dy * up, a.y - up + dx * up];
  const side = (id: string, face: number, wide: number, off: number, shade: number, shadow: NonNullable<Pose['edge']>['shadow']): Pose => ({
    id, item: { ...a.next, face }, x: x + dx * off * half, y: y + dy * off * half, scale: a.scale, tilt, turn: wide, up, alpha: a.alpha, z: a.z, pointed: false, edge: { shade, shadow },
  });
  // The first is drawn first, so the shadow lies under both.
  return [side(`${a.id}~`, t.next, sin, -cos, cos * 0.4, { wide: cos + sin, off: cos * half }), side(a.id, t.face, cos, sin, sin * 0.4, null)];
}

export class Motion {
  private actors = new Map<string, Actor>();
  private size = '';
  /** The piece last put down by hand, and where: the rules may give it another name there. */
  private put: { id: string; kind: string; x: number; y: number } | null = null;
  private laid: Drag = null;
  /** The piece whose place was left by the one put down: the next stone of a heap is simply there. */
  private next = '';
  private quake: (Quake & { age: number }) | null = null;
  /** True while something is still moving. */
  busy = false;

  /** Every piece on the table, lowest first. */
  poses(): Pose[] {
    const all = [...this.actors.values()].filter((a) => !(a.next.unseen && a.z < 5e3)).sort((a, b) => a.z - b.z);
    const q = this.quake;
    const jolted = (a: Actor): Actor => {
      if (!q || a.printed || a.z >= 1e6) return a;
      const j = jolt(q, a.id, q.age / QUAKE_MS);
      const size = Math.min(a.item.w, a.item.h, 90);
      return { ...a, x: a.x + j.x * size, y: a.y + j.y * size, up: a.up + j.up * size, tilt: a.tilt + j.tilt };
    };
    return all.map(jolted).flatMap((a) => (a.rolling ? rolled(a, a.rolling) : [a]));
  }

  /** Rattles every loose piece but one in the hand. Where a piece belongs never changes, so each ends where it was. */
  shake(quake: Quake): void {
    this.quake = { ...quake, age: 0 };
    this.busy = true;
  }

  sync(scene: Scene, prev: Scene | null, o: SyncOptions): void {
    // A phone turned round is a new layout, not a play: nothing travels.
    const size = `${scene.width}x${scene.height}`;
    if (this.size !== size) this.actors.clear();
    const first = this.actors.size === 0;
    this.size = size;
    // Motion turned off part way: everything is where it was going.
    if (!o.move) this.quake = null;
    if (!o.move)
      for (const [id, a] of this.actors) {
        if (a.leaving) this.actors.delete(id);
        else if (a.journey) [a.x, a.y, a.tilt, a.scale, a.alpha, a.journey] = [a.toX, a.toY, a.toTilt, 1, 1, null];
      }
    const at = (id: string | undefined) => {
      if (id === undefined) return null;
      const i = scene.items.find((i) => i.id === id) ?? prev?.items.find((i) => i.id === id);
      return i ? centre(i) : null;
    };
    this.rename(scene);
    if (!o.drag?.down) this.put = null;
    const seen = new Set<string>();
    let dealt = 0;
    scene.items.forEach((item, order) => {
      const id = pieceId(item);
      seen.add(id);
      let { x, y } = centre(item);
      let tilt = item.tilt ?? 0;
      let a = this.actors.get(id);
      const mine = o.drag?.id === item.id ? o.drag : null;
      // Put down, and waiting for the rules: it lies where the hand left it, unless it is another piece there by now.
      if (mine?.down && a && !(this.laid === mine && !this.put)) {
        [x, y, tilt] = [mine.down.x, mine.down.y, mine.tilt ?? 0];
        [this.put, this.laid] = [{ id, kind: item.kind, x, y }, mine];
      }
      if (!a || a.leaving) {
        a = { id, item, next: item, x, y, toX: x, toY: y, tilt, toTilt: tilt, scale: 1, turn: 1, up: 0, lift: 0, liftTo: 0, alpha: 1, z: order, pointed: false, journey: null, turning: null, rolling: null, sliding: null, tracked: '', leaving: false, top: 0, printed: false };
        this.actors.set(id, a);
        const from = at(item.from);
        if (id === this.next) this.next = '';
        else if (o.move && from) {
          [a.x, a.y] = [from.x, from.y];
          a.journey = { ...from, tilt: 0, scale: 0.7, alpha: 0, age: 0, wait: dealt++ * DEAL_GAP, ms: TRAVEL, arc: 26 };
          a.alpha = 0;
        } else if (o.move && !first && o.height(item) > 0) {
          a.journey = { x, y, tilt, scale: 1.3, alpha: 0, age: 0, wait: 0, ms: 280, arc: 16 };
          a.alpha = 0;
        }
        if (o.move && !first && item.rolled) a.rolling = rollOf(item, 0);
      } else {
        const turned = o.move && item.side !== undefined && a.next.side !== undefined && item.side !== a.next.side;
        const grew = a.next.w / item.w;
        if (o.move && item.rolled && item.rolled !== a.next.rolled) a.rolling = rollOf(item, a.next.face ?? 0);
        a.next = item;
        if (turned) a.turning = 0;
        else if (a.turning === null) a.item = item;
        const resting = Math.abs(a.toX - x) < 0.5 && Math.abs(a.toY - y) < 0.5 && Math.abs(grew - 1) < 0.01 && a.toTilt === tilt;
        if (!resting) {
          [a.toX, a.toY, a.toTilt] = [x, y, tilt];
          // Turning takes the short way round: 270 to 0 is a quarter turn, not three.
          a.tilt = tilt + ((((a.tilt - tilt) % 360) + 540) % 360) - 180;
          if (o.move) {
            const far = Math.hypot(x - a.x, y - a.y);
            a.journey = { x: a.x, y: a.y, tilt: a.tilt, scale: a.scale * grew, alpha: a.alpha, age: 0, wait: 0, ms: Math.min(520, TRAVEL * (0.55 + far / 700)), arc: Math.min(34, far / 9) };
          } else {
            [a.x, a.y, a.tilt, a.scale, a.alpha] = [x, y, tilt, 1, 1];
            a.journey = null;
          }
        }
      }
      if (item.track?.key !== a.sliding?.track.key) a.sliding = null;
      if (item.track && item.track.key !== a.tracked) {
        a.tracked = item.track.key;
        if (o.move) {
          a.sliding = { track: item.track, age: 0 };
          Object.assign(a, along(item.track, 0), { toX: x, toY: y, tilt, scale: 1, alpha: 1, journey: null });
        }
      }
      const held = mine && !mine.down ? mine : null;
      if (held) {
        [a.x, a.y] = [x + held.dx, y + held.dy];
        [a.tilt, a.scale, a.alpha] = [held.tilt ?? 0, held.scale ?? 1, 1];
        a.journey = null;
        // Not at rest, so letting go starts a journey home or on to the new place.
        a.toX = Number.POSITIVE_INFINITY;
      }
      a.printed = o.height(item) === 0;
      a.pointed = o.hover === item.id && item.moveIndex !== undefined;
      const raise = item.raise ?? LIFT;
      a.liftTo = held ? (held.up ?? 30) : item.selected && !mine?.down ? raise : a.pointed ? raise / 2 : 0;
      // The hand has already eased it up.
      if (held?.up !== undefined) a.lift = a.liftTo;
      if (!o.move) {
        a.lift = a.liftTo;
        a.turning = a.rolling = a.sliding = null;
        a.turn = 1;
        a.item = item;
      }
      // Held above moving, moving above chosen, chosen above its neighbours. A chosen place printed on the board stays under what stands on it.
      a.top = mine?.down || (item.selected && o.height(item) > 0) ? 5e3 : 0;
      a.z = held ? 1e6 : order + (a.journey ? 1e4 : a.top);
      a.up = a.lift;
    });
    for (const [id, a] of this.actors) {
      if (seen.has(id) || a.leaving) continue;
      if (!o.move) {
        this.actors.delete(id);
        continue;
      }
      const to = at(scene.gone?.[id] ?? a.next.to);
      a.leaving = true;
      a.liftTo = 0;
      [a.toX, a.toY] = to ? [to.x, to.y] : [a.x, a.y];
      a.journey = { x: a.x, y: a.y, tilt: a.tilt, scale: a.scale, alpha: a.alpha, age: 0, wait: 0, ms: to ? 460 : 170, arc: to ? 22 : 0 };
    }
    this.tick(0);
  }

  /** A stone from your heap is a stone on the board once it lies there: the same piece, so it is not dealt in again. */
  private rename(scene: Scene): void {
    const put = this.put;
    const a = put && this.actors.get(put.id);
    if (!a) return;
    const lying = scene.items.find((i) => {
      const [at, old] = [centre(i), this.actors.get(pieceId(i))];
      return i.kind === put.kind && (!old || old.leaving) && Math.hypot(put.x - at.x, put.y - at.y) < i.w / 2;
    });
    if (!lying) return;
    this.actors.delete(put.id);
    this.next = put.id;
    a.id = pieceId(lying);
    a.leaving = false;
    this.actors.set(a.id, a);
    this.put = null;
  }

  tick(ms: number): void {
    this.busy = false;
    if (this.quake && (this.quake.age += ms) >= QUAKE_MS) this.quake = null;
    if (this.quake) this.busy = true;
    for (const [id, a] of this.actors) {
      let arc = 0;
      const j = a.journey;
      if (j) {
        j.age += ms;
        const p = clamp((j.age - j.wait) / j.ms);
        const e = a.leaving ? smooth(p) : out(p);
        a.x = j.x + (a.toX - j.x) * e;
        a.y = j.y + (a.toY - j.y) * e;
        a.tilt = j.tilt + (a.toTilt - j.tilt) * e;
        a.scale = a.leaving ? j.scale + (0.45 - j.scale) * e : j.scale + (1 - j.scale) * settle(p);
        a.alpha = a.leaving ? j.alpha * (1 - clamp(p * 3 - 2)) : j.alpha + (1 - j.alpha) * clamp(p * 3);
        arc = p < 1 ? Math.sin(Math.PI * p) * j.arc : 0;
        if (p >= 1) {
          if (a.leaving) {
            this.actors.delete(id);
            continue;
          }
          a.journey = null;
          if (a.z >= 1e4 && a.z < 1e6) a.z += a.top - 1e4;
          [a.scale, a.alpha] = [1, 1];
        } else this.busy = true;
      }
      if (a.sliding) {
        a.sliding.age += ms;
        const { track, age } = a.sliding;
        if (age >= track.at.at(-1)![0]) [a.x, a.y, a.sliding] = [a.toX, a.toY, null];
        else {
          Object.assign(a, along(track, age));
          this.busy = true;
        }
      }
      if (a.turning !== null) {
        a.turning += ms;
        const p = clamp(a.turning / TURN);
        a.turn = Math.abs(Math.cos(p * Math.PI));
        if (p >= 0.5) a.item = a.next;
        if (p >= 1) [a.turning, a.turn] = [null, 1];
        else this.busy = true;
      }
      if (a.rolling) {
        a.rolling.age += ms;
        if (a.rolling.age >= a.rolling.ms) a.rolling = null;
        else this.busy = true;
      }
      a.lift += (a.liftTo - a.lift) * Math.min(1, ms / 70);
      if (Math.abs(a.liftTo - a.lift) < 0.2) a.lift = a.liftTo;
      else this.busy = true;
      a.up = a.lift + arc;
    }
  }
}
