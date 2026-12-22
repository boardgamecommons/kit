// Room for bigger words. A model places its labels for ordinary text; when the player's text is larger, the Kit parts the ones that would now
// lie over each other and keeps them all on the table. Pure, so node can test it.
import type { Label, Scene } from './scene.ts';

export type Placed = Label & { size: number };

/** `scale` is the player's text setting, 1 for ordinary. `measure` is how wide a label's words are in ems. */
export function arrange(scene: Pick<Scene, 'width' | 'height'>, labels: Label[], scale: number, measure: (l: Label) => number): Placed[] {
  const boxes = labels.map((l) => {
    const size = (l.size ?? 16) * scale;
    const w = Math.min(measure(l) * size, l.fit ?? Infinity);
    const lead = { start: 0, middle: w / 2, end: w }[l.align ?? 'middle'];
    return { l, size, w, h: size * 0.96, left: l.x - lead, lead, y: l.y };
  });
  // Ordinary text is where the model put it, to the unit.
  if (scale > 1) {
    for (const b of boxes) b.left = Math.max(4, Math.min(scene.width - b.w - 4, b.left));
    const order = [...boxes].sort((a, b) => a.y - b.y);
    for (let pass = 0; pass < 6; pass++)
      for (const [i, a] of order.entries())
        for (const b of order.slice(i + 1)) {
          const over = (a.h + b.h) / 2 - (b.y - a.y);
          if (over <= 0.01 || a.left + a.w <= b.left || b.left + b.w <= a.left) continue;
          a.y -= over / 2;
          b.y += over / 2;
        }
    for (const b of boxes) b.y = Math.max(b.h / 2, Math.min(scene.height - b.h / 2, b.y));
  }
  return boxes.map((b) => ({ ...b.l, size: b.size, x: b.left + b.lead, y: b.y }));
}
