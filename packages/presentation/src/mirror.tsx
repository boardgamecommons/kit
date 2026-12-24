// The accessibility mirror: a real button over every item a player can try, pixel-aligned with the stage, at
// least 44 px, in reading order, with keyboard focus. The canvas and the compat SVG are aria-hidden; this is
// what screen readers, keyboards and the checks use; items with nothing to press become the group's description. Dragging (@dnd-kit) is an extra: every drag has a tap.
import { DndContext, PointerSensor, useDraggable, useDroppable, useSensor, useSensors, type DragEndEvent, type DragMoveEvent, type DragStartEvent } from '@dnd-kit/core';
import { useRef, type CSSProperties, type MouseEvent, type PointerEvent } from 'react';
import { useBoardKeys } from './keys.ts';
import { pressable } from './point.ts';
import type { Pointer } from './pointer.ts';
import { LIFT, targetAriaLabel, type Item, type Scene } from './scene.ts';

/** A finger aiming at an item on a board with `Scene.aim`: where it is on the stage, in CSS px, and how wide the stage is. */
export interface Aim { id: string; x: number; y: number; width: number }
export type Drag = { id: string; dx: number; dy: number } | null;

export const place = (s: Scene, i: Item): CSSProperties => ({
  left: `${((i.x + i.w / 2) / s.width) * 100}%`,
  // The target goes up with a chosen piece, and over its neighbours.
  top: `${((i.y + i.h / 2 - (i.selected ? (i.raise ?? LIFT) : 0)) / s.height) * 100}%`,
  zIndex: i.selected ? 1 : undefined,
  width: `${(i.w / s.width) * 100}%`,
  height: `${(i.h / s.height) * 100}%`,
  rotate: i.tilt ? `${i.tilt}deg` : undefined,
});

function Target({ scene, item, onPick, onConfirm, pointer }: { scene: Scene; item: Item; onPick: (i: Item) => void; onConfirm?: () => void; pointer?: Pointer }) {
  const drag = useDraggable({ id: item.id, disabled: !item.draggable });
  const drop = useDroppable({ id: `drop:${item.id}`, disabled: !item.dropTarget });
  const data = Object.fromEntries(Object.entries(item.data ?? {}).map(([k, v]) => [`data-${k}`, v]));
  const ref = (el: HTMLElement | null) => {
    drag.setNodeRef(el);
    drop.setNodeRef(el);
  };
  // A drop-only area is not something to press, so it is no button and screen readers skip it.
  if (item.move === undefined && item.select === undefined) return <div ref={ref} className="mirror-zone" style={place(scene, item)} aria-hidden="true" data-over={drop.isOver || undefined} {...data} />;
  return (
    <button
      ref={ref}
      type="button"
      className="mirror-target"
      style={place(scene, item)}
      aria-label={targetAriaLabel(item.label, item.tag)}
      aria-pressed={Boolean(item.selected || item.pressed)}
      data-item={item.id}
      data-move-index={item.moveIndex}
      data-legal={item.moveIndex !== undefined}
      data-over={drop.isOver || undefined}
      {...data}
      {...(item.draggable ? drag.listeners : {})}
      aria-describedby={item.draggable ? drag.attributes['aria-describedby'] : undefined}
      onClick={() => onPick(item)}
      // Enter chooses and Enter again confirms, or Confirm is a Tab past every other move on the board. A screen reader's
      // press is a click with no key, so it only ever chooses.
      onKeyDown={(e) => {
        if (e.key !== 'Enter' || e.repeat || e.metaKey || e.ctrlKey || e.altKey || !item.selected || !onConfirm) return;
        e.preventDefault();
        onConfirm();
      }}
      onPointerEnter={(e) => e.pointerType === 'mouse' && pointer?.set(item.id)}
      onPointerLeave={() => pointer?.id === item.id && pointer.set(null)}
      onFocus={(e) => e.currentTarget.matches(':focus-visible') && pointer?.set(item.id)}
      onBlur={() => pointer?.id === item.id && pointer.set(null)}
    >
      {item.tag && <span className="card-tag" aria-hidden="true">{item.tag}</span>}
    </button>
  );
}

/** A tap on it chooses something, and does not yet play it. */
const onlyChoice = (i: Item) => i.select !== undefined && i.move === undefined;

/** `onDrag` reports where a dragged item is, so the renderers can draw it under the pointer. `onConfirm` plays the chosen move; it is left out while none waits. */
export function Mirror({ scene, label, onPick, onConfirm, onDrag, onAim, pointer }: { scene: Scene; label: string; onPick: (i: Item) => void; onConfirm?: () => void; onDrag: (d: Drag) => void; onAim?: (a: Aim | null) => void; pointer?: Pointer }) {
  // A short press is a tap; only a move of 8 px starts a drag.
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 8 } }));
  const unit = (e: DragMoveEvent) => {
    const box = (e.activatorEvent.target as HTMLElement).closest('.stage')!.getBoundingClientRect();
    return { id: String(e.active.id), dx: (e.delta.x / box.width) * scene.width, dy: (e.delta.y / box.height) * scene.height };
  };
  const end = (e: DragEndEvent) => {
    onDrag(null);
    pointer?.set(null);
    const item = scene.items.find((i) => i.id === e.active.id);
    if (!item || !e.over) return;
    // A piece that is a choice was chosen when the drag began, so the place it lands on holds the move.
    const target = scene.items.find((i) => `drop:${i.id}` === e.over!.id);
    onPick(item.select !== undefined && target?.move !== undefined ? target : item);
  };
  const start = (e: DragStartEvent) => {
    const item = scene.items.find((i) => i.id === e.active.id);
    if (item && onlyChoice(item) && !item.selected) onPick(item);
  };
  const targets = scene.items.filter((i) => pressable(i) || i.dropTarget);
  // Aiming goes by whose centre is nearest, never by which 44 px button happens to lie on top.
  const aiming = useRef<{ item: Item | null; finger: number } | null>(null);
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
    aiming.current = { item, finger: e.pointerId };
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
      if (e.pointerType === 'mouse' || !e.isPrimary) return;
      e.stopPropagation();
      e.currentTarget.setPointerCapture(e.pointerId);
      track(e);
    },
    onPointerMove: (e: PointerEvent<HTMLElement>) => aiming.current?.finger === e.pointerId && track(e),
    onPointerUp(e: PointerEvent<HTMLElement>) {
      // Sliding off the board and lifting there chooses nothing.
      const item = aiming.current?.item;
      if (aiming.current?.finger !== e.pointerId) return;
      lifted.current = performance.now();
      letGo();
      if (item) onPick(item);
    },
    onPointerCancel: (e: PointerEvent<HTMLElement>) => aiming.current?.finger === e.pointerId && letGo(),
    // The browser's own click follows a lift; the lens has already chosen. Enter and a screen reader's press have no click count.
    onClickCapture: (e: MouseEvent<HTMLElement>) => e.detail > 0 && performance.now() - lifted.current < 500 && e.stopPropagation(),
  };
  const root = useRef<HTMLDivElement>(null);
  const keys = useBoardKeys(root, scene.items);
  const facts = scene.items.filter((i) => !pressable(i));
  return (
    <DndContext sensors={sensors} onDragStart={start} onDragMove={(e) => (onDrag(unit(e)), pointer?.set(e.over ? String(e.over.id).slice('drop:'.length) : null))} onDragEnd={end} onDragCancel={() => (onDrag(null), pointer?.set(null))} accessibility={{ restoreFocus: true, screenReaderInstructions: { draggable: 'Press to choose it, or drag it onto the table.' } }}>
      <div ref={root} className="mirror" role="group" {...keys} data-aim={scene.aim || undefined} {...aim} aria-label={label} aria-describedby="board-facts">
        <p id="board-facts" hidden>
          {facts.map((i) => i.label).filter(Boolean).join('. ')}
        </p>
        {targets.map((item) => (
          <Target key={item.id} scene={scene} item={item} onPick={onPick} onConfirm={onConfirm} pointer={pointer} />
        ))}
      </div>
    </DndContext>
  );
}
