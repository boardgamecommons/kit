// What a lesson is talking about: which things are ringed, and where the keyboard goes.
import type { Item } from './scene.ts';

/** `focus` counts the times the shell asked for the keyboard to go there. */
export interface Point { ids: string[]; focus: number }

export const pressable = (i: Item) => i.move !== undefined || i.select !== undefined;

/** Where the keyboard goes: the first thing pointed at that can be pressed and isn't chosen already, so asking again after choosing a tile goes to its square. */
export function pointFocus(items: Item[], ids: string[]): Item | undefined {
  const named = ids.flatMap((id) => items.filter((i) => i.id === id && pressable(i)));
  return named.find((i) => !i.selected) ?? named[0];
}

/** The part of a piece that shows: a card in a fan is covered by the next one, and a ring round all of it would cross its neighbours. */
export function showing(items: Item[], i: Item): Item {
  const over = items.slice(items.indexOf(i) + 1).filter((j) => j.kind === i.kind && j.x > i.x && j.x < i.x + i.w && Math.abs(j.y - i.y) < i.h / 4);
  return over.length ? { ...i, w: Math.min(...over.map((j) => j.x)) - i.x } : i;
}
