// What a lesson is talking about, and where the keyboard goes.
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

export const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

/** The thing an arrow key goes to from `from`: the nearest one that way, straight ahead before off to a side. Tab still visits every one. */
export function towards(items: Item[], from: Item, key: string): Item | null {
  const way = ARROWS[key];
  if (!way) return null;
  const [x, y] = [from.x + from.w / 2, from.y + from.h / 2];
  let [found, best]: [Item | null, number] = [null, Infinity];
  for (const i of items) {
    if (i.id === from.id || !pressable(i)) continue;
    const [dx, dy] = [i.x + i.w / 2 - x, i.y + i.h / 2 - y];
    const ahead = dx * way[0] + dy * way[1];
    const aside = Math.abs(dx * way[1]) + Math.abs(dy * way[0]);
    if (ahead <= 1 || aside > ahead * 2) continue;
    if (ahead + aside * 2 < best) [found, best] = [i, ahead + aside * 2];
  }
  return found;
}
