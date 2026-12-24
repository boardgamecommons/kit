// The keyboard on the board. Tab goes through everything in reading order; the arrow keys go to what lies in that direction, so the far side
// of a board is a few presses away. When the piece the keyboard was on leaves the table, the nearest thing left takes its place.
import { useLayoutEffect, useRef, type FocusEvent, type KeyboardEvent, type RefObject } from 'react';
import { pressable } from './point.ts';
import type { Item } from './scene.ts';

const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
const middle = (i: Item) => ({ x: i.x + i.w / 2, y: i.y + i.h / 2 });

/** The thing to press that lies nearest in a direction, straight ahead before off to the side. */
export function towards(items: Item[], from: Item, [dx, dy]: [number, number]): Item | undefined {
  const at = middle(from);
  let [best, cost]: [Item | undefined, number] = [undefined, Infinity];
  for (const i of items) {
    if (i.id === from.id || !pressable(i)) continue;
    const to = middle(i);
    const ahead = (to.x - at.x) * dx + (to.y - at.y) * dy;
    const aside = Math.abs((to.x - at.x) * dy) + Math.abs((to.y - at.y) * dx);
    // A neighbour in the same row can sit a little higher, as cards in a fanned hand do. That is not "up".
    if (ahead <= Math.min(from.w, from.h) / 4 || aside > ahead * 3) continue;
    const c = ahead + aside * 2;
    if (c < cost) [best, cost] = [i, c];
  }
  return best;
}

/** The thing to press nearest to where `gone` was. */
export function nearestTo(items: Item[], gone: Item): Item | undefined {
  const at = middle(gone);
  const far = (i: Item) => Math.hypot(middle(i).x - at.x, middle(i).y - at.y);
  return items.filter(pressable).reduce<Item | undefined>((best, i) => (best && far(best) <= far(i) ? best : i), undefined);
}

/** Handlers for the element `root`, which holds a button with `data-item` for each thing to press. */
export function useBoardKeys(root: RefObject<HTMLElement | null>, items: Item[]) {
  const on = useRef<Item | null>(null);
  const focus = (i: Item | undefined) => i && root.current?.querySelector<HTMLElement>(`button[data-item="${CSS.escape(i.id)}"]`)?.focus();
  const itemOf = (el: EventTarget) => items.find((i) => i.id === (el as HTMLElement).dataset.item);
  useLayoutEffect(() => {
    // Focus falls to the page itself only when the button that had it is gone.
    if (!on.current || document.activeElement !== document.body || !document.hasFocus()) return;
    focus(items.find((i) => i.id === on.current!.id && pressable(i)) ?? nearestTo(items, on.current));
  }, [items]);
  return {
    onFocus: (e: FocusEvent<HTMLElement>) => void (on.current = itemOf(e.target) ?? null),
    onBlur: () => void (on.current = null),
    onKeyDown(e: KeyboardEvent<HTMLElement>) {
      const way = ARROWS[e.key];
      const from = way && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey && itemOf(e.target);
      if (!from) return;
      e.preventDefault();
      focus(towards(items, from, way));
    },
  };
}
