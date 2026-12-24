// Words on the table, as page text over the stage (table design rules, section 2).
import { useMemo, useSyncExternalStore, type CSSProperties } from 'react';
import { arrange } from './arrange.ts';
import type { Pointer } from './pointer.ts';
import type { Label, Scene } from './scene.ts';

const PULL = { start: '0', middle: '-50%', end: '-100%' } as const;

let g: CanvasRenderingContext2D | null = null;
function ems(l: Label): number {
  g ??= document.createElement('canvas').getContext('2d')!;
  g.font = `${l.look === 'strong' ? 750 : l.look === 'badge' ? 700 : 400} 100px ${getComputedStyle(document.body).fontFamily}`;
  return g.measureText(l.text).width / 97 + (l.look === 'badge' ? 1.2 : 0);
}

export function Labels({ scene, labels, pointer, textScale }: { scene: Scene; labels: Label[]; pointer: Pointer; textScale: number }) {
  // A preview says its own value, so the badge under it stands aside.
  const told = useSyncExternalStore(pointer.listen, () => scene.items.find((i) => i.id === pointer.id && i.preview?.value) ?? null);
  const under = (l: Label) => told && l.look === 'badge' && l.x > told.x && l.x < told.x + told.w && l.y > told.y && l.y < told.y + told.h;
  // Enlarged bars above and below leave the stage up to a tenth smaller, so its words grow that much more to come out as large as asked.
  const scale = textScale > 1 ? textScale * (1 + 0.1 * Math.min(1, textScale - 1)) : 1;
  const placed = useMemo(() => arrange(scene, labels, scale, ems), [scene, labels, scale]);
  return (
    <div className="labels" aria-hidden="true">
      {placed.map((l) => (
        <span
          key={l.id}
          className="label"
          data-look={l.look}
          data-printed={l.within ? '' : undefined}
          hidden={under(l) || undefined}
          style={{ left: `${(l.x / scene.width) * 100}%`, top: `${(l.y / scene.height) * 100}%`, '--size': l.size / scene.width, '--pull': PULL[l.align ?? 'middle'], maxWidth: l.fit && `${(l.fit / scene.width) * 100}%`, color: l.colour, '--tone': l.tone } as CSSProperties}
        >
          {l.text}
        </span>
      ))}
    </div>
  );
}
