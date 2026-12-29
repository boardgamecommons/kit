// The accessibility mirror: a real button over every item a player can try, pixel-aligned with the stage, at
// least 44 px, in reading order, with keyboard focus. The canvas and the compat SVG are aria-hidden; this is
// what screen readers, keyboards and the checks use; items with nothing to press become the group's description. Dragging (@dnd-kit) is an extra: every drag has a tap.
import { DndContext, PointerSensor, useDraggable, useSensor, useSensors, type DragStartEvent } from '@dnd-kit/core';
import { useEffect, useRef, useSyncExternalStore, type CSSProperties, type MouseEvent, type PointerEvent } from 'react';
import { restOn, targetsOf, type Hand } from './hand.ts';
import { useBoardKeys } from './keys.ts';
import { motionOff } from './motion-setting.ts';
import { pressable } from './point.ts';
import type { Pointer } from './pointer.ts';
import { LIFT, targetAriaLabel, type Item, type Scene } from './scene.ts';

/** A finger aiming at an item on a board with `Scene.aim`: where it is on the stage, in CSS px, and how wide the stage is. */
export interface Aim { id: string; x: number; y: number; width: number }

export const place = (s: Scene, i: Item): CSSProperties => ({
  left: `${((i.x + i.w / 2) / s.width) * 100}%`,
  // The target goes up with a chosen piece, and over its neighbours.
  top: `${((i.y + i.h / 2 - (i.selected ? (i.raise ?? LIFT) : 0)) / s.height) * 100}%`,
  // A man in hand is only drawn over its neighbours: their squares still take the tap.
  zIndex: i.selected && pressable(i) ? 1 : undefined,
  width: `${(i.w / s.width) * 100}%`,
  height: `${(i.h / s.height) * 100}%`,
  rotate: i.tilt ? `${i.tilt}deg` : undefined,
});

function Target({ scene, item, onPick, onConfirm, pointer }: { scene: Scene; item: Item; onPick: (i: Item) => void; onConfirm?: () => void; pointer?: Pointer }) {
  const held = item.draggable || item.brings !== undefined;
  const drag = useDraggable({ id: item.id, disabled: !held });
  const data = Object.fromEntries(Object.entries(item.data ?? {}).map(([k, v]) => [`data-${k}`, v]));
  // Something to pick up that is no choice by itself, such as your heap of stones. Its places have the buttons, so screen readers skip it.
  if (!pressable(item)) return <div ref={drag.setNodeRef} className={held ? 'mirror-handle' : 'mirror-zone'} style={place(scene, item)} aria-hidden="true" data-drag={held || undefined} {...data} {...(held ? drag.listeners : {})} />;
  const name = targetAriaLabel(item.label, item.tag);
  const touch = (e: PointerEvent<HTMLElement>, down: boolean) =>
    pointer?.touch(() => {
      const box = e.currentTarget.closest('.mirror')!.getBoundingClientRect();
      return { id: item.id, x: ((e.clientX - box.left) / box.width) * scene.width, y: ((e.clientY - box.top) / box.height) * scene.height, down };
    });
  const away = () => pointer?.touch(() => null);
  return (
    <button
      ref={drag.setNodeRef}
      type="button"
      className="mirror-target"
      style={place(scene, item)}
      aria-label={name}
      aria-pressed={Boolean(item.selected || item.pressed)}
      data-item={item.id}
      data-move-index={item.moveIndex}
      data-legal={item.moveIndex !== undefined}
      data-drag={held || undefined}
      {...data}
      {...(held ? drag.listeners : {})}
      aria-describedby={item.draggable ? drag.attributes['aria-describedby'] : undefined}
      onClick={() => onPick(item)}
      // Enter chooses and Enter again confirms, or Confirm is a Tab past every other move on the board. A screen reader's
      // press is a click with no key, so it only ever chooses.
      onKeyDown={(e) => {
        if (e.key !== 'Enter' || e.repeat || e.metaKey || e.ctrlKey || e.altKey || !item.selected || !onConfirm) return;
        e.preventDefault();
        onConfirm();
      }}
      // On the way down, so the drag library still hears it.
      onPointerDownCapture={(e) => touch(e, true)}
      onPointerMove={(e) => (e.pointerType === 'mouse' || e.buttons > 0) && touch(e, e.buttons > 0)}
      onPointerUp={(e) => (e.pointerType === 'mouse' ? touch(e, false) : away())}
      onPointerCancel={away}
      onPointerEnter={(e) => e.pointerType === 'mouse' && pointer?.set(item.id)}
      onPointerLeave={() => {
        away();
        if (pointer?.id === item.id) pointer.set(null);
      }}
      onFocus={(e) => e.currentTarget.matches(':focus-visible') && pointer?.set(item.id)}
      onBlur={() => pointer?.id === item.id && pointer.set(null)}
    >
      {/* Chrome on Android gives TalkBack no name for a pressed or unpressed button with nothing written in it, whatever its label. */}
      <span className="sr-only">{name}</span>
      {item.tag && <span className="card-tag" aria-hidden="true">{item.tag}</span>}
    </button>
  );
}

/** A tap on it chooses something, and does not yet play it. */
const onlyChoice = (i: Item) => i.select !== undefined && i.move === undefined;

/** The status line already says what a drag did, so the drag library adds nothing for a screen reader. */
const QUIET = { onDragStart: () => undefined, onDragOver: () => undefined, onDragEnd: () => undefined, onDragCancel: () => undefined };

/** Outlines where the piece in the hand may come to lie, and more strongly where letting go would put it now. A place with a
 * preview lights itself. */
function Landing({ scene, hand }: { scene: Scene; hand: Hand }) {
  const item = useSyncExternalStore(hand.listen, () => hand.item);
  const over = useSyncExternalStore(hand.listen, () => hand.over);
  if (!item) return null;
  const all = targetsOf(scene, item);
  // On a board of many places, only the one it is over.
  const shown = (all.length > 3 ? all.filter((t) => t.id === over?.id) : all).filter((t) => !t.preview && (t.rest || t.w <= item.w * 1.6));
  return (
    <div className="landing" aria-hidden="true">
      {shown.map((t) => {
        const { x, y, tilt } = restOn(t);
        const { w, h } = t.rest ?? t;
        return <span key={t.id} data-over={t.id === over?.id || undefined} style={place(scene, { ...t, x: x - w / 2, y: y - h / 2, w, h, tilt, selected: false })} />;
      })}
    </div>
  );
}

/** `onDrop` hears which item was let go over which place. `onConfirm` plays the chosen move; it is left out while none waits. */
export function Mirror({ scene, label, hand, onPick, onConfirm, onDrop, onAim, pointer }: { scene: Scene; label: string; hand: Hand; onPick: (i: Item) => void; onConfirm?: () => void; onDrop: (item: Item, target: Item, brought?: Item) => void; onAim?: (a: Aim | null) => void; pointer?: Pointer }) {
  // A short press is a tap; only a move of 8 px starts a drag.
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 8 } }));
  const root = useRef<HTMLDivElement>(null);
  const latest = useRef({ scene, onDrop, onPick });
  latest.current = { scene, onDrop, onPick };
  const letGoOf = useRef<(() => void) | null>(null);
  useEffect(() => void hand.sync(scene), [scene]);
  useEffect(() => () => letGoOf.current?.(), []);

  /** Follows one pointer from the moment its piece is lifted. The hand moves once a frame, however often the pointer reports. */
  const follow = (from: Item, e: { pointerId: number; pointerType: string; clientX: number; clientY: number }) => {
    const at = (p: { clientX: number; clientY: number }) => {
      const box = root.current!.getBoundingClientRect();
      const unit = box.width / latest.current.scene.width;
      return { x: (p.clientX - box.left) / unit, y: (p.clientY - box.top) / unit, unit };
    };
    const items = latest.current.scene.items;
    const item = from.brings === undefined ? from : items.find((i) => i.id === from.brings && i.draggable);
    if (!item) return;
    const { x, y, unit } = at(e);
    letGoOf.current?.();
    hand.lift(item, { x, y, fromX: x, fromY: y, unit, touch: e.pointerType !== 'mouse', still: motionOff(), brought: from === item ? undefined : from });
    root.current!.dataset.holding = '';
    let seen = e;
    const move = (p: globalThis.PointerEvent) => {
      if (p.pointerId !== e.pointerId) return;
      // A phone reports several positions a frame. All of them count towards how fast a card was thrown.
      const all = p.getCoalescedEvents?.() ?? [];
      for (const c of all.length ? all : [p]) hand.move(at(c).x, at(c).y, c.timeStamp);
      seen = p;
    };
    let last = performance.now();
    let frame = 0;
    const beat = (t: number) => {
      frame = requestAnimationFrame(beat);
      hand.step(t - last, latest.current.scene);
      last = t;
      pointer?.set(hand.over?.id ?? null);
      if (!hand.item) letGoOf.current?.();
    };
    frame = requestAnimationFrame(beat);
    const key = (k: KeyboardEvent) => k.key === 'Escape' && letGoOf.current?.();
    // The drag library lets go when the frame changes size, which a longer status line or a phone's address bar does. So the hand has its own end.
    const up = (p: globalThis.PointerEvent) => {
      if (p.pointerId !== e.pointerId) return;
      // A busy page may have drawn nothing since the finger moved, or have heard none of its moves, so the hand catches up before it lets go.
      if (p.clientX !== seen.clientX || p.clientY !== seen.clientY) move(p);
      hand.step(Math.max(8, performance.now() - last), latest.current.scene);
      release(p.timeStamp);
    };
    const lost = (p: Event) => (p instanceof PointerEvent ? p.pointerId === e.pointerId : document.hidden) && letGoOf.current?.();
    window.addEventListener('pointermove', move);
    // On the way down, so it comes before the drag library's own end.
    window.addEventListener('pointerup', up, true);
    window.addEventListener('pointercancel', lost);
    document.addEventListener('visibilitychange', lost);
    window.addEventListener('keydown', key);
    letGoOf.current = () => {
      letGoOf.current = null;
      cancelAnimationFrame(frame);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up, true);
      window.removeEventListener('pointercancel', lost);
      document.removeEventListener('visibilitychange', lost);
      window.removeEventListener('keydown', key);
      hand.drop();
      pointer?.set(null);
      if (root.current) delete root.current.dataset.holding;
    };
  };
  const release = (t: number) => {
    const done = hand.release(t, latest.current.scene);
    letGoOf.current?.();
    if (done?.refused) latest.current.onPick(done.item);
    else if (done?.target) latest.current.onDrop(done.item, done.target, done.brought);
  };
  /** A tile is chosen as it is picked up, and its square holds the move. A card for a pile is chosen by laying it there. */
  const take = (item: Item) => {
    const pile = item.onto !== undefined && !targetsOf(scene, item).some(pressable);
    if (item.lifts !== undefined) onPick({ ...item, select: item.lifts, move: undefined });
    else if (onlyChoice(item) && !item.selected && !pile) onPick(item);
  };
  const start = (e: DragStartEvent) => {
    const item = scene.items.find((i) => i.id === e.active.id);
    if (!item) return;
    take(item);
    follow(item, e.activatorEvent as globalThis.PointerEvent);
  };
  const end = () => release(performance.now());
  const targets = scene.items.filter((i) => pressable(i) || i.dropTarget || i.draggable);
  // Aiming goes by whose centre is nearest, never by which 44 px button happens to lie on top.
  const aiming = useRef<{ item: Item | null; finger: number; x: number; y: number; held: boolean; from: Item | null } | null>(null);
  const lifted = useRef(-Infinity);
  const nearest = (e: PointerEvent<HTMLElement>): Aim & { item: Item | null } => {
    const box = e.currentTarget.getBoundingClientRect();
    const [x, y] = [e.clientX - box.left, e.clientY - box.top];
    const k = scene.width / box.width;
    let [item, best]: [Item | null, number] = [null, Infinity];
    for (const i of scene.items) {
      if (!pressable(i)) continue;
      const d = Math.hypot(x * k - i.x - i.w / 2, y * k - i.y - i.h / 2);
      if (d < best && d < Math.max(i.w, i.h)) [item, best] = [i, d];
    }
    return { item, id: item?.id ?? '', x, y, width: box.width };
  };
  const track = (e: PointerEvent<HTMLElement>) => {
    const { item, ...at } = nearest(e);
    aiming.current = { x: e.clientX, y: e.clientY, held: false, from: item, ...aiming.current, item, finger: e.pointerId };
    const a = aiming.current;
    // Sliding from an empty space brings a piece to the finger. A tap there still only chooses.
    if (a.from?.brings !== undefined) {
      if (Math.hypot(e.clientX - a.x, e.clientY - a.y) < 8) return pointer?.set(item?.id ?? null);
      a.held = true;
      take(a.from);
      return follow(a.from, { pointerId: e.pointerId, pointerType: e.pointerType, clientX: a.x, clientY: a.y });
    }
    pointer?.set(item?.id ?? null);
    onAim?.(item && at);
  };
  const letGo = () => {
    aiming.current = null;
    pointer?.set(null);
    onAim?.(null);
  };
  const aim = scene.aim && {
    onPointerDownCapture(e: PointerEvent<HTMLElement>) {
      if (e.pointerType === 'mouse' || !e.isPrimary || (e.target as HTMLElement).closest('.mirror-handle')) return;
      e.stopPropagation();
      e.currentTarget.setPointerCapture(e.pointerId);
      track(e);
    },
    onPointerMove: (e: PointerEvent<HTMLElement>) => aiming.current?.finger === e.pointerId && !aiming.current.held && track(e),
    onPointerUp(e: PointerEvent<HTMLElement>) {
      // Sliding off the board and lifting there chooses nothing.
      if (aiming.current?.finger !== e.pointerId) return;
      const { item, held } = aiming.current;
      lifted.current = performance.now();
      letGo();
      if (held) return release(e.timeStamp);
      if (item) onPick(item);
    },
    onPointerCancel: (e: PointerEvent<HTMLElement>) => aiming.current?.finger === e.pointerId && (letGoOf.current?.(), letGo()),
    // The browser's own click follows a lift; the lens has already chosen. Enter and a screen reader's press have no click count.
    onClickCapture: (e: MouseEvent<HTMLElement>) => e.detail > 0 && performance.now() - lifted.current < 500 && e.stopPropagation(),
  };
  const keys = useBoardKeys(root, scene.items);
  const facts = scene.items.filter((i) => !pressable(i));
  return (
    <DndContext sensors={sensors} onDragStart={start} onDragEnd={end} accessibility={{ restoreFocus: true, announcements: QUIET, screenReaderInstructions: { draggable: 'Press to choose it, or drag it onto the table.' } }}>
      <div ref={root} className="mirror" role="group" {...keys} data-aim={scene.aim || undefined} {...aim} aria-label={label} aria-describedby="board-facts">
        <p id="board-facts" hidden>
          {facts.map((i) => i.label).filter(Boolean).join('. ')}
        </p>
        {targets.map((item) => (
          <Target key={item.id} scene={scene} item={item} onPick={onPick} onConfirm={onConfirm} pointer={pointer} />
        ))}
      </div>
      <Landing scene={scene} hand={hand} />
    </DndContext>
  );
}
