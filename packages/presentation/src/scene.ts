// The semantic presentation model (ADR 0005 (b) 4): one description of what the table shows. The PixiJS stage,
// the Compatibility (SVG) renderer and the accessibility mirror all read it, so the Compatibility renderer is
// never a second game. Positions are in the scene's own units; renderers scale them to the screen.
// Part of @boardgamecommons/presentation, which every Kit game's frame imports.
import type { Json } from '@boardgamecommons/core';

export interface Item {
  id: string;
  /** Kind of thing, for the renderers: 'card', 'cell', 'zone'... */
  kind: string;
  x: number;
  y: number;
  w: number;
  h: number;
  /** The accessible name the mirror gives its button, and the compat renderer's title. */
  label: string;
  /** What a tap proposes. Set on every item a player may try, legal or not: the shell explains a refusal. */
  move?: Json;
  /** A choice that is not a move yet, such as which tile to place: a tap hands it to the model as `local`. */
  select?: string;
  /** Index in frame.legalMoves when the move is legal. Becomes data-move-index. */
  moveIndex?: number;
  /** The shell's pending move: chosen, waiting for Confirm. */
  selected?: boolean;
  /** A short word shown on the target, such as Pass or Play, when the stage alone can't say it. */
  tag?: string;
  /** Extra data-* attributes on the mirror button (test hooks such as data-cell). */
  data?: Record<string, string>;
  /** Accepts a dragged item: dropping one here proposes the dragged item's move. */
  dropTarget?: boolean;
  /** May be dragged onto a drop target (tap still works: drag never replaces tap). */
  draggable?: boolean;
}

export interface Scene<I extends Item = Item> {
  width: number;
  height: number;
  /** Narrowest the stage may draw on a touch screen, in CSS px, so every target stays 44 px without overlapping;
   * a smaller screen pans the stage. */
  minWidth?: number;
  /** Optional override for the narrowest the stage may draw on a fine pointer, in CSS px, so every target stays
   * at least 24 px without overlapping; when omitted, Table computes it from interactive items. */
  minWidthFine?: number;
  /** One line that answers "whose turn, and what can I do". */
  status: string;
  /** Action-specific label for the shell confirm button (e.g. "Pass 3 cards left", "Play Q♠"). */
  confirmLabel?: string;
  /** Short phase/hand badge shown in the shell top bar (e.g. "Hand 1 · Passing"). */
  badge?: string;
  items: I[];
}

const FINE_TARGET = 24;

/** Minimum stage width in CSS px for fine pointers so no interactive target shrinks below 24×24 CSS px. */
export function minWidthFine(scene: Scene): number | undefined {
  if (scene.minWidthFine !== undefined) return scene.minWidthFine;
  if (scene.width <= 0 || scene.height <= 0) return undefined;
  let minW = Infinity;
  let minH = Infinity;
  for (const i of scene.items) {
    if ((i.move !== undefined || i.select !== undefined) && i.w > 0 && i.h > 0) {
      if (i.w < minW) minW = i.w;
      if (i.h < minH) minH = i.h;
    }
  }
  if (!Number.isFinite(minW) || !Number.isFinite(minH)) return undefined;
  return Math.ceil(Math.max((FINE_TARGET / minW) * scene.width, (FINE_TARGET / minH) * scene.height * (scene.width / scene.height)));
}

/** Legal index of a move, or undefined, for building items. */
export const indexOf = (legal: Json[], move: Json): number | undefined => {
  const key = JSON.stringify(move);
  const i = legal.findIndex((m) => JSON.stringify(m) === key);
  return i < 0 ? undefined : i;
};

/** High Contrast marks, the same in every game and both renderers: a white ring on a black halo round a legal
 * target, and a yellow one round the chosen target. Draw the halo wider and first, as its own shape. */
export const HC_MARK = { legal: '#ffffff', chosen: '#ffd400', halo: '#000000' } as const;

/** A design token from the document (tokens follow dark mode and High Contrast), for the renderers. */
export const token = (name: string): string => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
