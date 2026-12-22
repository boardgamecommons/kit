// Words on the table, as page text over the stage (table design rules, section 2).
import { useSyncExternalStore, type CSSProperties } from 'react';
import type { Pointer } from './pointer.ts';
import type { Label, Scene } from './scene.ts';

const PULL = { start: '0', middle: '-50%', end: '-100%' } as const;

export function Labels({ scene, labels, pointer }: { scene: Scene; labels: Label[]; pointer: Pointer }) {
  // A preview says its own value, so the badge under it stands aside.
  const told = useSyncExternalStore(pointer.listen, () => scene.items.find((i) => i.id === pointer.id && i.preview?.value) ?? null);
  const under = (l: Label) => told && l.look === 'badge' && l.x > told.x && l.x < told.x + told.w && l.y > told.y && l.y < told.y + told.h;
  return (
    <div className="labels" aria-hidden="true">
      {labels.map((l) => (
        <span
          key={l.id}
          className="label"
          data-look={l.look}
          hidden={under(l) || undefined}
          style={{ left: `${(l.x / scene.width) * 100}%`, top: `${(l.y / scene.height) * 100}%`, '--size': (l.size ?? 16) / scene.width, '--pull': PULL[l.align ?? 'middle'], color: l.colour } as CSSProperties}
        >
          {l.text}
        </span>
      ))}
    </div>
  );
}
