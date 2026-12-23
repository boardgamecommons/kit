// What a lesson is talking about: a ring round each thing it names, over the stage, on every renderer.
import type { CSSProperties } from 'react';
import type { Item, Scene } from './scene.ts';

/** `focus` counts the times the shell asked for the keyboard to go there. */
export interface Point { ids: string[]; focus: number }

export const pressable = (i: Item) => i.move !== undefined || i.select !== undefined;

/** Where the keyboard goes: the first thing pointed at that can be pressed and isn't chosen already, so asking again after choosing a tile goes to its square. */
export function pointFocus(items: Item[], ids: string[]): Item | undefined {
  const named = ids.flatMap((id) => items.filter((i) => i.id === id && pressable(i)));
  return named.find((i) => !i.selected) ?? named[0];
}

export function Pointed({ scene, ids, place }: { scene: Scene; ids: string[]; place: (s: Scene, i: Item) => CSSProperties }) {
  return (
    <div className="pointed" aria-hidden="true">
      {scene.items.filter((i) => ids.includes(i.id)).map((i) => <span key={i.id} data-point={i.id} style={place(scene, i)} />)}
    </div>
  );
}
