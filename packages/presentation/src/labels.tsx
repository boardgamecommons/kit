// Words on the table, as page text over the stage (table design rules, section 2).
import type { CSSProperties } from 'react';
import type { Label, Scene } from './scene.ts';

const PULL = { start: '0', middle: '-50%', end: '-100%' } as const;

export function Labels({ scene, labels }: { scene: Scene; labels: Label[] }) {
  return (
    <div className="labels" aria-hidden="true">
      {labels.map((l) => (
        <span
          key={l.id}
          className="label"
          data-look={l.look}
          style={{ left: `${(l.x / scene.width) * 100}%`, top: `${(l.y / scene.height) * 100}%`, '--size': (l.size ?? 16) / scene.width, '--pull': PULL[l.align ?? 'middle'], color: l.colour } as CSSProperties}
        >
          {l.text}
        </span>
      ))}
    </div>
  );
}
