// Words on the table, as page text over the stage (table design rules, section 2).
import { useMemo, useSyncExternalStore, type CSSProperties } from 'react';
import { arrange } from './arrange.ts';
import type { Hand } from './hand.ts';
import type { Pointer } from './pointer.ts';
import type { Label, Scene } from './scene.ts';

const PULL = { start: '0', middle: '-50%', end: '-100%' } as const;

let g: CanvasRenderingContext2D | null = null;
function ems(l: Label): number {
  g ??= document.createElement('canvas').getContext('2d')!;
  g.font = `${l.look === 'strong' ? 750 : l.look === 'badge' ? 700 : 400} 100px ${getComputedStyle(document.body).fontFamily}`;
  return g.measureText(l.text).width / 97 + (l.look === 'badge' ? 1.2 : 0);
}

/** One label. While the piece with its id is in the hand, or put down and waiting for the rules, the words go with it. */
function Words({ scene, label: l, size, hand, hidden }: { scene: Scene; label: Label; size: number; hand: Hand; hidden: boolean }) {
  const held = useSyncExternalStore(hand.listen, () => (hand.now()?.id === l.id ? hand.now() : null));
  const [x, y] = held ? [l.x + held.dx, l.y + held.dy - (held.up ?? 0)] : [l.x, l.y];
  return (
    <span
      className="label"
      data-look={l.look}
      data-printed={l.within ? '' : undefined}
      hidden={hidden || undefined}
      style={{ left: `${(x / scene.width) * 100}%`, top: `${(y / scene.height) * 100}%`, '--size': (size * (held?.scale ?? 1)) / scene.width, '--pull': PULL[l.align ?? 'middle'], maxWidth: l.fit && `${(l.fit / scene.width) * 100}%`, color: l.colour, '--tone': l.tone } as CSSProperties}
    >
      {l.text}
    </span>
  );
}

export function Labels({ scene, labels, pointer, hand, textScale }: { scene: Scene; labels: Label[]; pointer: Pointer; hand: Hand; textScale: number }) {
  // A preview says its own value, so the badge under it stands aside.
  const told = useSyncExternalStore(pointer.listen, () => scene.items.find((i) => i.id === pointer.id && i.preview?.value) ?? null);
  const under = (l: Label) => told && l.look === 'badge' && l.x > told.x && l.x < told.x + told.w && l.y > told.y && l.y < told.y + told.h;
  // Enlarged bars above and below leave the stage up to a tenth smaller, so its words grow that much more to come out as large as asked.
  const scale = textScale > 1 ? textScale * (1 + 0.1 * Math.min(1, textScale - 1)) : 1;
  const placed = useMemo(() => arrange(scene, labels, scale, ems), [scene, labels, scale]);
  return (
    <div className="labels" aria-hidden="true">
      {placed.map((l) => (
        <Words key={l.id} scene={scene} label={l} size={l.size} hand={hand} hidden={Boolean(under(l))} />
      ))}
    </div>
  );
}
