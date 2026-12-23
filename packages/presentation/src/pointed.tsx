// A ring round each thing a lesson talks about, over the stage, on every renderer.
import type { CSSProperties } from 'react';
import { showing } from './point.ts';
import type { Item, Scene } from './scene.ts';

export function Pointed({ scene, ids, place }: { scene: Scene; ids: string[]; place: (s: Scene, i: Item) => CSSProperties }) {
  return (
    <div className="pointed" aria-hidden="true">
      {scene.items.filter((i) => ids.includes(i.id)).map((i) => <span key={i.id} data-point={i.id} style={place(scene, showing(scene.items, i))} />)}
    </div>
  );
}
