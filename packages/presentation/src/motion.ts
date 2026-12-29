// The motion engine: compares one Scene with the next and moves the pieces between them. One actor stands for one physical
// piece (Item.piece, or its id). A piece whose place changed travels; a new one is dealt in from Item.from, or set down; one
// that left goes to Item.to, or is lifted away; one whose Item.side changed turns over; a die whose Item.rolled changed tumbles; one with
// an Item.track follows it. Pure logic with no drawing, so the
// PixiJS stage and the Compatibility renderer show the same motion and node can test it.
// A game may say that some of its pieces handle like cards (SyncOptions.card). Those glide on springs, lean under a finger, make room for each other
// in a fan and turn over in the air.
import type { Drag } from './hand.ts';
import { beside, capped } from './lean.ts';
import type { Finger } from './pointer.ts';
import { hop, rollOf, SPIN, tumbling, type Roll } from './roll.ts';
import { along, LIFT, type Item, type Scene, type Track } from './scene.ts';
import { QUAKE_MS, jolt, type Quake } from './shake.ts';
import { carried, come, spring, type Spring } from './spring.ts';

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
  /** On a card: how far it leans, in degrees about its width and its upright. Never more than LEAN. */
  lean?: { x: number; y: number };
  /** On a card turning over: degrees about its upright, up to 90 either way. `turn` says the same as a width. */
  flip?: number;
  /** On a card: where the light catches it, from -1 to 1 across and down its face, and how strongly. Under a finger it never lags. */
  sheen?: { x: number; y: number; a: number };
}

/** A piece has just come down on the table. */
export interface Landing {
  stuff?: Item['stuff'];
  id: string;
  x: number;
  /** 0 laid down, 1 thrown hard. */
  hard: number;
  /** This player let go of it there. */
  mine: boolean;
}

/** Pieces with physical positions. A tracked shot has its own trajectory and impact cues. */
export const solid = (i: Item): boolean => !!i.stuff && !i.track &&
  (i.kind === 'man' || i.kind === 'stone' || (i.kind === 'disc' && i.side !== undefined) || i.kind === 'domino');

interface Journey { contact?: Landing; x: number; y: number; tilt: number; scale: number; alpha: number; age: number; wait: number; ms: number; arc: number }
/** What a card has beside other pieces. Each spring goes towards the number beside it. */
interface Card {
  fan: string;
  x: Spring;
  y: Spring;
  leanX: Spring;
  leanY: Spring;
  part: Spring;
  press: Spring;
  light: Spring;
  to: { x: number; y: number; part: number; press: number; light: number };
  /** The light's place on the card, at once and never by a spring. */
  at: { x: number; y: number };
  /** How long ago it came down, while that still shows. */
  landed: number | null;
  /** How hard its landing will be, or null for one nobody hears. */
  hard: number | null;
  mine: boolean;
}
interface Actor extends Pose {
  next: Item;
  toX: number;
  toY: number;
  toTilt: number;
  lift: number;
  liftSpeed: number;
  liftTo: number;
  card: Card | null;
  impact?: number;
  held: boolean;
  down: boolean;
  /** How long ago it was refused, while its head still shakes. */
  refused: number | null;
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
  muted?: boolean;
  drag: Drag;
  hover: string | null;
  /** 0 for something printed on the table, which appears in place and is never set down. */
  height(item: Item): number;
  /** For a piece that handles like a card: the fan it is held in, or '' when it lies by itself. Null for any other piece. */
  card?(item: Item): string | null;
  /** The same card with its back up. One that comes from another piece, such as a seat, then turns over on the way. */
  reverse?(item: Item): Item;
}

export const TRAVEL = 380;
export const TURN = 320;
const DEAL_GAP = 38;

/** Stiffness of each spring, in radians a second. */
const GLIDE = 20;
const SNAP = 32;
const RAISE = 25;
const EASE = 22;
/** 0.96 of the way in 120 ms. */
const PRESS = 42;
/** A card touches the table this far along its glide, and is then only sliding to a stop. */
const TOUCH = 0.96;
/** How long a glide takes to touch down, in ms. */
export const LAND_MS = 250;
const PRESSED = 0.96;
const BUMP_MS = 120;
const REFUSE_MS = 280;
/** Degrees a card leans under a finger at its very edge, and for each unit a second it is carried. */
const UNDER = 12;
const DRAG = 0.011;
/** More cards than this setting off at once are a deal, and a deal is not a volley of slaps. */
const VOLLEY = 4;

const out = (t: number) => 1 - (1 - t) ** 3;
const smooth = (t: number) => t * t * (3 - 2 * t);
/** Runs a little past the end and comes back, like a card put down. */
export const settle = (t: number) => 1 + 2.2 * (t - 1) ** 3 + 1.2 * (t - 1) ** 2;
const clamp = (t: number) => Math.max(0, Math.min(1, t));

export const pieceId = (i: Item): string => i.piece ?? i.id;
const centre = (i: Item) => ({ x: i.x + i.w / 2, y: i.y + i.h / 2 });

const card = (fan: string, x: number, y: number): Card => ({
  fan, x: { x, v: 0 }, y: { x: y, v: 0 }, leanX: { x: 0, v: 0 }, leanY: { x: 0, v: 0 }, part: { x: 0, v: 0 }, press: { x: 1, v: 0 }, light: { x: 0, v: 0 },
  to: { x: 0, y: 0, part: 0, press: 1, light: 0 }, at: { x: 0, y: 0 }, landed: null, hard: null, mine: false,
});

/** How a card is drawn: leaning, pushed aside by its neighbour, pressed, and giving a little as it lands. */
function posed(a: Actor): Pose {
  const c = a.card;
  const head = a.refused === null ? 0 : Math.sin((a.refused / REFUSE_MS) * Math.PI * 4) * (1 - a.refused / REFUSE_MS) * Math.min(9, a.item.w * 0.08);
  if (!c) {
    const press = a.impact === undefined ? 0 : 0.035 * Math.sin(Math.PI * a.impact / BUMP_MS);
    return head || press ? { ...a, x: a.x + head, scale: a.scale * (1 - press) } : a;
  }
  const p = c.landed === null ? 1 : c.landed / BUMP_MS;
  const bump = p < 1 ? Math.sin(Math.PI * p) : 0;
  const t = a.turning === null ? 0 : smooth(clamp(a.turning / LAND_MS));
  const glint = Math.max(c.light.x, bump * 0.7);
  return {
    ...a, x: a.x + c.part.x + head, scale: a.scale * c.press.x * (1 - 0.035 * bump),
    lean: { x: capped(c.leanX.x), y: capped(c.leanY.x) }, flip: t < 0.5 ? t * 180 : t * 180 - 180,
    sheen: glint > 0.004 ? { ...(c.light.x > bump * 0.7 ? c.at : { x: 0, y: 0 }), a: glint } : undefined,
  };
}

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
  private finger: Finger | null = null;
  private hover: string | null = null;
  private move = true;
  private muted = false;
  private width = 0;
  /** The pieces that have come down since somebody last took them from here. */
  readonly landings: Landing[] = [];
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
    return all.map(jolted).flatMap((a) => (a.rolling ? rolled(a, a.rolling) : [posed(a)]));
  }

  /** Rattles every loose piece but one in the hand. Where a piece belongs never changes, so each ends where it was. */
  shake(quake: Quake): void {
    this.quake = { ...quake, age: 0 };
    this.busy = true;
  }

  /** A finger or a mouse is here now, or has gone. Only cards feel it. */
  reach(finger: Finger | null): void {
    this.finger = finger;
    this.aim();
    this.tick(0);
    // The light on a card moves with the finger even when every spring is at rest.
    this.busy = true;
  }

  /** Shakes a piece's head: the rules will not have it. */
  refuse(itemId: string): void {
    if (!this.move) return;
    for (const a of this.actors.values()) if (a.next.id === itemId && !a.leaving) [a.refused, this.busy] = [0, true];
  }

  /** Everything still on its way is there, for a player who has seen enough. Nothing in the hand changes. */
  finish(): void {
    this.quake = null;
    for (const [id, a] of this.actors) {
      if (a.leaving) this.actors.delete(id);
      if (a.held) continue;
      if (a.journey || a.sliding) this.settle(a);
      a.impact = undefined;
      [a.item, a.turning, a.turn, a.rolling, a.refused] = [a.next, null, 1, null, null];
    }
    this.tick(0);
  }

  private settle(a: Actor): void {
    [a.x, a.y, a.tilt, a.scale, a.alpha, a.journey, a.sliding] = [a.toX, a.toY, a.toTilt, 1, 1, null, null];
    if (a.card) a.card = card(a.card.fan, a.x, a.y);
    if (a.z >= 1e4 && a.z < 1e6) a.z += a.top - 1e4;
  }

  /** Works out what the finger, or failing that the pointer or the keyboard, does to every card: the one under it lifts and leans away, and those
   * beside it in the same fan make room, each less than the one before. */
  private aim(): void {
    const cards = [...this.actors.values()].filter((a) => a.card && !a.leaving);
    if (!cards.length) return;
    const free = this.move && !cards.some((a) => a.held);
    const finger = free ? this.finger : null;
    const on = free ? cards.find((a) => a.next.id === (finger?.id ?? this.hover)) : undefined;
    const row = on?.card!.fan ? cards.filter((a) => a.card!.fan === on.card!.fan && Math.abs(a.toY - on.toY) < on.next.h * 0.4).sort((a, b) => a.toX - b.toX) : on ? [on] : [];
    for (const a of cards) {
      const c = a.card!;
      const i = on ? row.indexOf(a) - row.indexOf(on) : 0;
      const near = on && row.includes(a) ? beside(i) : 0;
      a.pointed = a === on && a.next.moveIndex !== undefined;
      if (!a.held) a.liftTo = this.raised(a);
      const half = a.next.w / 2;
      // Never pushed off the table.
      const aside = i && near ? (Math.sign(i) * half * 0.32) / Math.abs(i) : 0;
      c.to.part = Math.max(Math.min(0, half - a.toX), Math.min(Math.max(0, this.width - half - a.toX), aside));
      if (!Number.isFinite(c.to.part)) c.to.part = 0;
      c.to.press = finger?.down && a === on ? PRESSED : 1;
      c.to.light = finger ? near : 0;
      [c.to.x, c.to.y] = [0, 0];
      if (!finger || !on || !near) continue;
      const [u, v] = [(finger.x - on.x) / (on.next.w / 2), (finger.y - on.y + on.up) / (on.next.h / 2)].map((n) => Math.max(-1, Math.min(1, n)));
      [c.to.x, c.to.y] = [-v * UNDER * near, u * UNDER * near];
      c.at = { x: Math.max(-1.6, Math.min(1.6, (finger.x - a.x) / half)), y: v };
    }
  }

  private raised(a: Actor): number {
    const raise = a.next.raise ?? LIFT;
    return a.next.selected && !a.down ? raise : a.pointed ? raise / 2 : 0;
  }

  /** Sends a card on its way, with the speed the hand gave it or the speed it already has. */
  private launch(a: Actor, mine = false): void {
    const c = a.card!;
    const [dx, dy] = [a.toX - a.x, a.toY - a.y];
    const speed = Math.hypot(c.x.v, c.y.v);
    c.x = { x: a.x, v: carried(c.x.v, dx, GLIDE) };
    c.y = { x: a.y, v: carried(c.y.v, dy, GLIDE) };
    // Back among the cards in a hand, it makes no sound.
    c.hard = c.fan && !mine ? null : Math.min(1, Math.max(speed / 1800, Math.hypot(dx, dy) / 1100));
    c.mine = mine;
    c.landed = null;
  }

  sync(scene: Scene, prev: Scene | null, o: SyncOptions): void {
    // A phone turned round is a new layout, not a play: nothing travels.
    const size = `${scene.width}x${scene.height}`;
    if (this.size !== size) this.actors.clear();
    const first = this.actors.size === 0;
    this.size = size;
    [this.move, this.hover, this.width] = [o.move, o.hover, scene.width];
    this.muted = !!o.muted;
    const away: Actor[] = [];
    const strikes: Journey[] = [];
    let gathering = 0;
    const heard = this.landings.length;
    // Motion turned off part way: everything is where it was going.
    if (!o.move) this.quake = null;
    if (!o.move)
      for (const [id, a] of this.actors) {
        if (a.leaving) this.actors.delete(id);
        else if (a.journey) this.settle(a);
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
      const fresh = !a || a.leaving;
      const previous = a?.journey;
      const dropping = !!mine?.down;
      const released = dropping || (!mine && (!a?.held || item.selected));
      const strike = solid(item) && released && !first && !a?.down;
      const distance = strike && a ? Math.hypot(x - a.x, y - a.y) : 0;
      if (!a || a.leaving) {
        a = { id, item, next: item, x, y, toX: x, toY: y, tilt, toTilt: tilt, scale: 1, turn: 1, up: 0, lift: 0, liftSpeed: 0, liftTo: 0, card: null, held: false, down: false, refused: null, alpha: 1, z: order, pointed: false, journey: null, turning: null, rolling: null, sliding: null, tracked: '', leaving: false, top: 0, printed: false };
        this.actors.set(id, a);
        const fan = o.card?.(item) ?? null;
        if (fan !== null) a.card = card(fan, x, y);
        const from = at(item.from);
        if (id === this.next) this.next = '';
        else if (o.move && from) {
          [a.x, a.y] = [from.x, from.y];
          a.journey = { ...from, tilt: 0, scale: 0.7, alpha: 0, age: 0, wait: dealt++ * DEAL_GAP, ms: TRAVEL, arc: 26 };
          a.alpha = 0;
          if (a.card) {
            this.launch(a);
            away.push(a);
            if (o.reverse) [a.item, a.turning] = [o.reverse(item), -a.journey.wait];
          }
        } else if (o.move && !first && o.height(item) > 0) {
          a.journey = { x, y, tilt, scale: 1.3, alpha: 0, age: 0, wait: 0, ms: 280, arc: 16 };
          a.alpha = 0;
          if (a.card) this.launch(a), away.push(a);
        } else if (!o.move && !first && a.card && !a.card.fan) this.land(a, 0.3);
        if (o.move && !first && item.rolled) a.rolling = rollOf(item, 0);
      } else {
        const turned = o.move && item.side !== undefined && a.next.side !== undefined && item.side !== a.next.side;
        const grew = a.next.w / item.w;
        if (o.move && item.rolled && item.rolled !== a.next.rolled) a.rolling = rollOf(item, a.next.face ?? 0);
        a.next = item;
        const fan = o.card?.(item) ?? null;
        if (fan === null) a.card = null;
        else (a.card ??= card(fan, a.x, a.y)).fan = fan;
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
            // Let go by hand, it keeps the speed the hand had. The rules answering finds it at rest, so it lands once.
            if (a.card) {
              const acknowledged = a.down && !mine && !a.card.fan;
              const pending = a.card.hard;
              this.launch(a, dropping || (acknowledged && a.card.mine));
              // A revealed hand can shift the trick. Slide to the new layout without a second slap.
              if (acknowledged) {
                a.journey.arc = 0;
                a.card.hard = pending;
              }
              away.push(a);
            }
          } else {
            if (a.card) a.card.mine = Boolean(mine?.down);
            if (a.card && !a.down && (a.card.mine || (!a.card.fan && !mine))) this.land(a, 0.3);
            [a.x, a.y, a.tilt, a.scale, a.alpha] = [x, y, tilt, 1, 1];
            a.journey = null;
          }
        }
      }
      // A preview and its acknowledgement share a destination. Only a new trip can strike the board.
      if (strike) {
        const trip = a.journey;
        const placed = dropping || (fresh ? !!item.from && !item.draggable : distance > item.w * 0.2 && !item.id.startsWith('hand:'));
        if (placed && (o.move ? trip && trip !== previous : fresh || distance > 0)) {
          const speed = Math.hypot(mine?.vx ?? 0, mine?.vy ?? 0);
          const travel = trip ? Math.hypot(x - trip.x, y - trip.y) : distance;
          const contact = { id: item.id, stuff: item.stuff, x, mine: dropping, hard: Math.min(1, Math.max(speed / 1600, travel / 650, 0.25)) };
          if (trip) {
            trip.contact = contact;
            strikes.push(trip);
          } else this.landings.push(contact);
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
        if (a.card) [a.card.x, a.card.y] = [{ x: a.x, v: held.vx ?? 0 }, { x: a.y, v: held.vy ?? 0 }];
      }
      [a.held, a.down] = [held !== null, Boolean(mine?.down)];
      a.printed = o.height(item) === 0;
      a.pointed = o.hover === item.id && item.moveIndex !== undefined;
      a.liftTo = held ? (held.up ?? 30) : this.raised(a);
      // The hand has already eased it up.
      if (held?.up !== undefined || !o.move) [a.lift, a.liftSpeed] = [a.liftTo, 0];
      if (!o.move) {
        a.impact = undefined;
        a.turning = a.rolling = a.sliding = a.refused = null;
        if (a.card) a.card = card(a.card.fan, a.x, a.y);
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
      a.journey = { x: a.x, y: a.y, tilt: a.tilt, scale: a.scale, alpha: a.alpha, age: 0, wait: to && a.card ? Math.min(4, gathering++) * 26 : 0, ms: to ? 380 : 170, arc: to ? 22 : 0 };
    }
    // A layout change or a whole rack re-spacing is quiet.
    if (strikes.length > VOLLEY) for (const j of strikes) if (!j.contact?.mine) j.contact = undefined;
    if (away.length > VOLLEY) for (const a of away) if (!a.card!.mine) a.card!.hard = null;
    if (this.landings.length - heard > VOLLEY) this.landings.push(...this.landings.splice(heard).filter((l) => l.mine));
    this.aim();
    this.tick(0);
  }

  private land(a: Actor, hard: number): void {
    this.landings.push({ id: a.next.id, x: a.toX, hard, mine: a.card!.mine });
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
      if (a.impact !== undefined) {
        if ((a.impact += ms) >= BUMP_MS || this.muted) a.impact = undefined;
        else this.busy = true;
      }
      let arc = 0;
      const j = a.journey;
      if (j) {
        j.age += ms;
        const c = a.leaving ? null : a.card;
        // Where time alone says a glide has got to: a card thrown hard is ahead of it.
        const p = c ? come(GLIDE, j.age - j.wait) : clamp((j.age - j.wait) / j.ms);
        const snap = !a.leaving && solid(a.next);
        const e = a.leaving ? smooth(p) : snap ? come(SNAP, j.age - j.wait) : out(p);
        let gliding = false;
        if (c) {
          const dt = Math.min(ms, Math.max(0, j.age - j.wait));
          const [x, y] = [spring(c.x, a.toX, GLIDE, dt, 0.3), spring(c.y, a.toY, GLIDE, dt, 0.3)];
          gliding = x || y || p < 0.995;
          [a.x, a.y] = [c.x.x, c.y.x];
        } else {
          a.x = j.x + (a.toX - j.x) * e;
          a.y = j.y + (a.toY - j.y) * e;
        }
        a.tilt = j.tilt + (a.toTilt - j.tilt) * (c ? p : e);
        a.scale = c ? j.scale + (1 - j.scale) * p : a.leaving ? j.scale + (0.45 - j.scale) * e : j.scale + (1 - j.scale) * (snap ? e : settle(p));
        a.alpha = a.leaving ? j.alpha * (1 - clamp(p * 3 - 2)) : j.alpha + (1 - j.alpha) * clamp(p * 3);
        // A card hangs, then comes down flat: highest two thirds of the way, and on the felt before it has stopped sliding.
        arc = c && p < TOUCH ? Math.sin(Math.PI * (p / TOUCH) ** 2) * j.arc : !c && p < 1 ? Math.sin(Math.PI * p) * j.arc : 0;
        if (snap) {
          arc = e < TOUCH ? Math.sin(Math.PI * e / TOUCH) * j.arc : 0;
          if (e >= TOUCH && j.contact) {
            this.landings.push(j.contact);
            j.contact = undefined;
            if (!this.muted && e < 0.999) a.impact = 0;
          }
        }
        if (c && p >= TOUCH && c.hard !== null) {
          this.land(a, c.hard);
          [c.hard, c.landed] = [null, this.muted ? null : 0];
        }
        if (c ? !gliding : snap ? e >= 0.999 : p >= 1) {
          if (a.leaving) {
            this.actors.delete(id);
            continue;
          }
          [a.x, a.y] = [a.toX, a.toY];
          a.journey = null;
          if (a.z >= 1e4 && a.z < 1e6) a.z += a.top - 1e4;
          [a.scale, a.alpha, a.tilt] = [1, 1, a.toTilt];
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
        const p = a.card ? smooth(clamp(a.turning / LAND_MS)) : clamp(a.turning / TURN);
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
      const lift = { x: a.lift, v: a.liftSpeed };
      if (spring(lift, a.liftTo, RAISE, ms, 0.2)) this.busy = true;
      [a.lift, a.liftSpeed] = [lift.x, lift.v];
      a.up = a.lift + arc;
      if (a.refused !== null) {
        if ((a.refused += ms) >= REFUSE_MS) a.refused = null;
        else this.busy = true;
      }
      const c = a.card;
      if (!c) continue;
      if (this.muted) c.landed = null;
      if (c.landed !== null) {
        if ((c.landed += ms) >= BUMP_MS) c.landed = null;
        else this.busy = true;
      }
      // Carried or flying, it leans the way it goes, as if the air held it back.
      const gone = a.held || (a.journey && !a.leaving);
      const [leanX, leanY] = gone && this.move ? [capped(-c.y.v * DRAG), capped(c.x.v * DRAG)] : [c.to.x, c.to.y];
      const moving = [spring(c.leanX, leanX, EASE, ms), spring(c.leanY, leanY, EASE, ms), spring(c.part, c.to.part, EASE, ms), spring(c.press, c.to.press, PRESS, ms, 0.0005), spring(c.light, c.to.light, EASE, ms, 0.004)];
      if (moving.includes(true)) this.busy = true;
    }
  }
}
