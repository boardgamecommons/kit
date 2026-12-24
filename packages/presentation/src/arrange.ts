// Room for bigger words. A model places its labels for ordinary text; when the player's text is larger, the Kit parts the ones that would now
// lie over each other and keeps them all on the table. Pure, so node can test it.
import type { Label, Scene } from './scene.ts';

/** How much of a line's height its ink fills, in ems. A number has no tails, so two lines can sit closer. */
const ink = (text: string) => (/^[\d+−]+$/.test(text) ? 0.76 : 0.96);

export type Placed = Label & { size: number };

/** `scale` is the player's text setting, 1 for ordinary. `measure` is how wide a label's words are in ems. */
export function arrange(scene: Pick<Scene, 'width' | 'height'>, labels: Label[], scale: number, measure: (l: Label) => number): Placed[] {
  const boxes = labels.map((full) => {
    const room = full.within ? Math.min(full.within.w / measure(full), full.within.h / ink(full.text)) : Infinity;
    const size = Math.max(full.size ?? 16, Math.min((full.size ?? 16) * scale, room));
    const l = full.short && measure(full) * size > (full.fit ?? Infinity) ? { ...full, text: full.short } : full;
    const w = Math.min(measure(l) * size, l.fit ?? Infinity);
    const lead = { start: 0, middle: w / 2, end: w }[l.align ?? 'middle'];
    return { l, size, w, h: size * ink(l.text), left: l.x - lead, lead, y: l.y };
  });
  // Ordinary text is where the model put it, to the unit.
  if (scale > 1) {
    const loose = boxes.filter((b) => !b.l.within);
    for (const b of loose) b.left = Math.max(4, Math.min(scene.width - b.w - 4, b.left));
    const order = [...loose].sort((a, b) => a.y - b.y);
    for (let pass = 0; pass < 12; pass++) {
      for (const [i, a] of order.entries())
        for (const b of order.slice(i + 1)) {
          const over = (a.h + b.h) / 2 - (b.y - a.y);
          if (over <= 0.01 || a.left + a.w <= b.left || b.left + b.w <= a.left) continue;
          // The two together stay centred where they were, so they stay centred in their box.
          const down = Math.max(0, Math.min(over, (a.h - (b.y - a.y)) / 2));
          a.y -= over - down;
          b.y += down;
        }
      // Held at the edge each time round, so its neighbours do the moving.
      for (const b of loose) b.y = Math.max(b.h / 2, Math.min(scene.height - b.h / 2, b.y));
    }
  }
  return boxes.map((b) => ({ ...b.l, size: b.size, x: b.left + b.lead, y: b.y }));
}
