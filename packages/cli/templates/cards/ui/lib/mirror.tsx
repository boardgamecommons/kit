// The accessibility mirror: a real button over every item a player can try, pixel-aligned with the stage, at
// least 44 px, in reading order, with keyboard focus. The canvas and the compat SVG are aria-hidden; this is
// what screen readers, keyboards and the checks use; items with nothing to press become the group's description. Dragging (@dnd-kit) is an extra: every drag has a tap.
import { DndContext, PointerSensor, useDraggable, useDroppable, useSensor, useSensors, type DragEndEvent, type DragMoveEvent } from '@dnd-kit/core';
import type { CSSProperties } from 'react';
import type { Item, Scene } from './scene.ts';

export type Drag = { id: string; dx: number; dy: number } | null;

const place = (s: Scene, i: Item): CSSProperties => ({
  left: `${((i.x + i.w / 2) / s.width) * 100}%`,
  top: `${((i.y + i.h / 2) / s.height) * 100}%`,
  width: `${(i.w / s.width) * 100}%`,
  height: `${(i.h / s.height) * 100}%`,
});

function Target({ scene, item, onPick }: { scene: Scene; item: Item; onPick: (i: Item) => void }) {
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
      aria-label={item.label}
      aria-pressed={Boolean(item.selected)}
      data-move-index={item.moveIndex}
      data-legal={item.moveIndex !== undefined}
      data-over={drop.isOver || undefined}
      {...data}
      {...(item.draggable ? drag.listeners : {})}
      aria-describedby={item.draggable ? drag.attributes['aria-describedby'] : undefined}
      onClick={() => onPick(item)}
    >
      {item.tag && <span className="card-tag" aria-hidden="true">{item.tag}</span>}
    </button>
  );
}

/** `onDrag` reports where a dragged item is, so the renderers can draw it under the pointer. */
export function Mirror({ scene, label, onPick, onDrag }: { scene: Scene; label: string; onPick: (i: Item) => void; onDrag: (d: Drag) => void }) {
  // A short press is a tap; only a move of 8 px starts a drag.
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 8 } }));
  const unit = (e: DragMoveEvent) => {
    const box = (e.activatorEvent.target as HTMLElement).closest('.stage')!.getBoundingClientRect();
    return { id: String(e.active.id), dx: (e.delta.x / box.width) * scene.width, dy: (e.delta.y / box.height) * scene.height };
  };
  const end = (e: DragEndEvent) => {
    onDrag(null);
    const item = scene.items.find((i) => i.id === e.active.id);
    if (item && e.over) onPick(item);
  };
  const pressable = (i: Item) => i.move !== undefined || i.select !== undefined;
  const targets = scene.items.filter((i) => pressable(i) || i.dropTarget);
  const facts = scene.items.filter((i) => !pressable(i) && !i.dropTarget);
  return (
    <DndContext sensors={sensors} onDragMove={(e) => onDrag(unit(e))} onDragEnd={end} onDragCancel={() => onDrag(null)} accessibility={{ restoreFocus: true, screenReaderInstructions: { draggable: 'Press to choose it, or drag it onto the table.' } }}>
      <div className="mirror" role="group" aria-label={label} aria-describedby="board-facts">
        <p id="board-facts" hidden>
          {facts.map((i) => i.label).join('. ')}
        </p>
        {targets.map((item) => (
          <Target key={item.id} scene={scene} item={item} onPick={onPick} />
        ))}
      </div>
    </DndContext>
  );
}
