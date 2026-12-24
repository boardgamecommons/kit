// Where one player's finger is, in words every other screen can place. Seats see the table from their own sides, so a touch is either on a
// thing by the name it has everywhere, or a place on the bare table measured from the player's own seat.
//
// This is also the guard for hidden information. Only what a game lists by name may be touched in front of others: anything else on the table,
// such as a card in the hand, and anything the player could choose just now, gives null, and null is never sent.
import type { SeatId, Touch } from '@boardgamecommons/core';
import { pressable } from '../point.ts';
import { LIFT, type Item, type Scene } from '../scene.ts';

export type { HandMoment, HandShown, Touch } from '@boardgamecommons/core';

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
  /** Its name on every player's screen. Leave it out for anything others must not know this player touched. */
  name?: string;
  /** The player could pick it just now, so a finger near it would give the choice away. */
  choice?: boolean;
  /** A tap here already does something else, even if only to say why not. */
  press?: boolean;
}

export interface XY {
  x: number;
  y: number;
}

/** One player's view of the table, in any units. */
export interface TouchTable {
  /** Where each player's hand reaches from. */
  seats: Record<SeatId, XY>;
  /** The bare table: an ellipse round its middle. */
  top: { x: number; y: number; rx: number; ry: number };
  /** Everything lying on it, lowest first. */
  boxes: Box[];
  /** The board lies the same way up for everyone, so a place on it is the same place on every screen. */
  fixed?: boolean;
  /** For a board with an aiming lens, which takes any finger this near a target. */
  aim?: number;
}

const near = (b: Box, x: number, y: number, by: number) => x > b.x - by && y > b.y - by && x < b.x + b.w + by && y < b.y + b.h + by;
const round = (n: number) => Math.round(n * 100) / 100;

/** What nobody may be shown pointing at: their own private things, and anything open to choose. */
const closedAt = (t: TouchTable, x: number, y: number, by: (b: Box) => number) => t.boxes.some((b) => (b.choice || b.name === undefined) && near(b, x, y, by(b)));

/** Where a seat's own side is, seen from the middle. */
function side(t: TouchTable, seat: SeatId): number | null {
  if (t.fixed) return 0;
  const s = t.seats[seat];
  return s ? Math.atan2((s.y - t.top.y) / t.top.ry, (s.x - t.top.x) / t.top.rx) : null;
}

/** What `seat` touches at a point, or null for somewhere that is nobody else's business. `finger` is how far off a fingertip may be. */
export function touchAt(t: TouchTable, seat: SeatId, x: number, y: number, finger = 0): Touch | null {
  const closed = (by: number) => closedAt(t, x, y, () => by);
  if (closed(0)) return null;
  const on = t.boxes.findLast((b) => near(b, x, y, 0));
  if (on) return { on: on.name! };
  if (closed(finger)) return null;
  const [u, v] = [(x - t.top.x) / t.top.rx, (y - t.top.y) / t.top.ry];
  const from = side(t, seat);
  const far = Math.hypot(u, v);
  if (from === null || far > 1) return null;
  const a = Math.atan2(v, u) - from;
  return { x: round(Math.cos(a) * far), y: round(Math.sin(a) * far) };
}

/** What a press at a point may become: 'tap' for the bare table, where a tap knocks; 'hold' for a thing whose own tap means something, so only
 * holding or sliding is a gesture; null where the finger belongs to the game. */
export function startsAt(t: TouchTable, seat: SeatId, x: number, y: number, finger = 0): 'tap' | 'hold' | null {
  if (touchAt(t, seat, x, y, finger) === null || t.boxes.some((b) => b.choice && near(b, x, y, finger))) return null;
  const pressed = t.boxes.some((b) => b.press && near(b, x, y, Math.max(finger, t.aim ?? 0)));
  return !pressed ? 'tap' : t.aim ? null : 'hold';
}

/** Where another player's touch is in this view, or null if this view has no such thing. A phone lays the table out differently from a wide
 * screen, so bare table there may be an empty square here. The hand then stays by its player, and never points at a move they did not touch. */
export function spotOf(t: TouchTable, seat: SeatId, touch: Touch): XY | null {
  if ('on' in touch) {
    const b = t.boxes.findLast((i) => i.name === touch.on);
    return b ? { x: b.x + b.w / 2, y: b.y + b.h / 2 } : null;
  }
  const from = side(t, seat);
  const far = Math.hypot(touch.x, touch.y);
  if (from === null || !(far <= 1.01)) return null;
  const a = Math.atan2(touch.y, touch.x) + from;
  const spot = { x: t.top.x + Math.cos(a) * far * t.top.rx, y: t.top.y + Math.sin(a) * far * t.top.ry };
  if (!closedAt(t, spot.x, spot.y, (b) => Math.min(b.w, b.h) / 5)) return spot;
  const s = t.seats[seat];
  return s ? { x: s.x + (t.top.x - s.x) * 0.08, y: s.y + (t.top.y - s.y) * 0.08 } : null;
}

export interface SceneTouch<I extends Item = Item> {
  seats: TouchTable['seats'];
  top: TouchTable['top'];
  fixed?: boolean;
  /** The name an item has on every player's screen. Return undefined unless everyone at the table sees this very item. */
  name(item: I): string | undefined;
  /** Printed on the table, such as a rail round the board: a touch there is on the bare table. */
  printed?(item: I): boolean;
}

/** A Scene as others may be shown it being touched. Whatever `name` does not name is private. An `unseen` item is not there to touch: what
 * lies under it is. */
export function sceneTouch<I extends Item>(scene: Scene<I>, o: SceneTouch<I>): TouchTable {
  return {
    seats: o.seats,
    top: o.top,
    fixed: o.fixed,
    aim: scene.aim ? Math.max(0, ...scene.items.filter(pressable).map((i) => Math.max(i.w, i.h) / 2)) : undefined,
    boxes: scene.items.filter((i) => !i.unseen && !o.printed?.(i)).map((i) => {
      // A chosen piece stands higher than it lay, and both places are it.
      const up = i.selected ? (i.raise ?? LIFT) : 0;
      return {
        x: i.x,
        y: i.y - up,
        w: i.w,
        h: i.h + up,
        name: o.name(i),
        choice: i.moveIndex !== undefined || i.select !== undefined || Boolean(i.draggable || i.dropTarget || i.selected),
        press: pressable(i),
      };
    }),
  };
}
