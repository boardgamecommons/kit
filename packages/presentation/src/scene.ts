// The semantic presentation model (ADR 0005 (b) 4): one description of what the table shows. The PixiJS stage,
// the Compatibility (2D canvas) renderer and the accessibility mirror all read it, so the Compatibility renderer is
// never a second game. Positions are in the scene's own units; renderers scale them to the screen.
// Part of @boardgamecommons/presentation, which every Kit game's frame imports.
import { canonicalJson, type Json, type SeatId } from '@boardgamecommons/core';
import type { Stuff } from './pulses.ts';

/** Explains a move on the board itself. The model works it out from the view; the Kit lights it up on every renderer. Say the same in the
 * item's `label`, for players who hear the table. */
export interface Preview {
  /** Ids of the items it concerns: the tiles it joins, the squares it threatens. Neighbours share one outline. */
  light?: string[];
  /** A few characters beside it, such as +5. */
  value?: string;
}

/** The lift of a chosen piece, unless its item says otherwise. */
export const LIFT = 14;

/** A path worked out beforehand, such as a disc's across a board. */
export interface Track {
  /** Another key is another path, to be followed from its start. */
  key: string;
  /** Points on the way, by the piece's middle: the time in milliseconds from the start, then x and y. In order of time, and at least one. */
  at: [ms: number, x: number, y: number][];
}

/** Where a track has got to after `ms`. */
export function along({ at }: Track, ms: number): { x: number; y: number } {
  let i = at.findIndex((p) => p[0] >= ms);
  if (i < 0) i = at.length - 1;
  const [t, x, y] = at[i];
  if (i === 0 || t <= ms) return { x, y };
  const [t0, x0, y0] = at[i - 1];
  const p = (ms - t0) / (t - t0);
  return { x: x0 + (x - x0) * p, y: y0 + (y - y0) * p };
}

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
  /** What this card or space does, in one short sentence. The shell says it when a player tries it, beside the rules' reason if they can't
   * play it now. */
  about?: string;
  /** Index in frame.legalMoves when the move is legal. Becomes data-move-index. */
  moveIndex?: number;
  /** The shell's pending move: chosen, waiting for Confirm. */
  selected?: boolean;
  /** Committed toggle or picked state exposed via aria-pressed without triggering pending-selection lift or highlight styles. */
  pressed?: boolean;
  /** A short word shown on the target, such as Pass or Play, when the stage alone can't say it. */
  tag?: string;
  /** Extra data-* attributes on the mirror button (test hooks such as data-cell). */
  data?: Record<string, string>;
  /** Takes a dragged item. Dropping one here plays the move at once, the dragged item's own or this one's: a deliberate drag is both the
   * choice and the confirmation. Where the item with the move also has a `select`, the drop only chooses, as a tap does. So does
   * dropping on a place that has only a `select`, such as the next stop of a chain, and so does dropping a piece that an empty space brought. */
  dropTarget?: boolean;
  /** May be dragged onto a drop target (tap still works: drag never replaces tap). Dragging an item with only a `select`
   * chooses it, and dropping it does what tapping the target does, so one model serves tap, drag and keyboard. */
  draggable?: boolean;
  /** The drop targets it may be dropped on, by id. Default: every one. */
  onto?: string[];
  /** For a drop target larger than a piece: where a piece dropped anywhere inside it comes to lie. */
  rest?: { x: number; y: number; w: number; h: number; tilt?: number };
  /** Dragging this picks up that item instead: a space that brings a stone from your supply, a bag that hands over a tile. If neither that
   * item nor the place it is dropped on has a move, this one's is played. Where the piece comes from somewhere else to a space that takes pieces
   * itself, the drag aims, and the drop only chooses: a stray slide over empty spaces must not cost a turn. */
  brings?: string;
  /** The `select` that picking it up chooses, where a tap does something else: a point that takes the checker you chose, and holds others you
   * may drag. Default: its own `select`. */
  lifts?: string;
  /** Not drawn unless a hand holds it, and not there for others to see touched: the next tile in a bag, or an area that only takes a drop. */
  unseen?: boolean;
  /** A light piece, such as a card: it hangs from the finger and swings, and a flick towards a drop target throws it there. */
  swing?: boolean;
  /** What it sounds and feels like in the hand. Default: a card if it swings, a tile if not. */
  stuff?: Stuff;
  /** The physical piece this item shows, when it is not `id`: a card in the hand and the same card on the table share one,
   * so it travels between them. A piece appears once in a Scene. */
  piece?: string;
  /** Id of the item this piece comes from when it first appears, such as a deck or a seat. */
  from?: string;
  /** Id of the item this piece goes to when it leaves the Scene. */
  to?: string;
  /** The exact way it goes to where it lies, for a thing that slides or is knocked about. It is followed once for each `key`, then the piece
   * is at rest where the item is. */
  track?: Track;
  /** Which way up it is, such as 'back' or 'face'. The piece turns over when this changes. */
  side?: string;
  /** The side of a die that is up, from 1. */
  face?: number;
  /** How many sides the die has. Default 6. */
  faces?: number;
  /** How often this die has been rolled: `Die.rolls`. When it changes, the piece tumbles and comes to rest on `face`. */
  rolled?: number;
  /** Degrees it lies turned, clockwise, such as a card in a fanned hand. */
  tilt?: number;
  /** What playing this would do, shown on the table while the pointer, the keyboard or a finger is on it, and once it is chosen. */
  preview?: Preview;
  /** Its short name on the aim lens, such as F6. */
  short?: string;
  /** How far it lifts when chosen, in scene units. Default 14; 0 for something set into the board. */
  raise?: number;
}

/** Words on the table: names, counts, scores. They are page text over the stage, so they stay sharp and follow the player's text size.
 * Screen readers read the items' own labels, not these. */
export interface Label {
  /** Give words printed on a piece the id of that piece: they then go with it while a player drags it. */
  id: string;
  x: number;
  y: number;
  text: string;
  /** Text size in scene units. Default 16. It never draws under 12 px. */
  size?: number;
  /** Which point of the text sits at (x, y). Default 'middle'. */
  align?: 'start' | 'middle' | 'end';
  /** Widest it may be, in scene units: a name that is longer, or enlarged, ends in an ellipsis. Default: as wide as its words. */
  fit?: number;
  /** Said instead of `text` where that does not fit, such as a seat's shape alone for `● Greta`. */
  short?: string;
  /** For words printed on a piece, such as a bid on its tile: the room they have. Enlarged text grows only as far as this and stays where it is,
   * instead of moving aside for its neighbours. */
  within?: { w: number; h: number };
  /** `strong` for the number or name that matters, `badge` for text on a pill. */
  look?: 'plain' | 'strong' | 'badge';
  colour?: string;
  /** The colour of words on the bare table, such as a pair's own. High contrast takes the table's cloth away, so there they use the page's ink. */
  tone?: string;
}

/** Where a player's figure stands, over the table and under the words. */
export interface FigureSpot {
  seat: SeatId;
  /** The middle of its base. */
  x: number;
  y: number;
  /** How wide its box is, in scene units. The figure fills most of it and stands up to one and a tenth times as tall. */
  size: number;
  /** The seat's colour in this game. Default: the Kit's colour for that seat. */
  tone?: string;
}

/** An item's id (or its piece's), or a point in scene units. */
export type Spot = string | { x: number; y: number };

export interface Scene<I extends Item = Item> {
  width: number;
  height: number;
  /** Narrowest the stage may draw on a touch screen, in CSS px, so every target stays 44 px without overlapping;
   * a smaller screen pans the stage. */
  minWidth?: number;
  /** Optional override for the narrowest the stage may draw on a fine pointer, in CSS px, so every target stays
   * at least 24 px without overlapping; when omitted, Table computes it from interactive items. */
  minWidthFine?: number;
  /** For a table that takes its time to show a move, with `useShown`: the `seq` of the newest move it has shown to the end. The shell keeps the
   * result back until the last one is. */
  shownTo?: number;
  /** One line that answers "whose turn, and what can I do". */
  status: string;
  /** Action-specific label for the shell confirm button (e.g. "Pass 3 cards left", "Play Q♠"). */
  confirmLabel?: string;
  /** Short phase/hand badge shown in the shell top bar (e.g. "Hand 1 · Passing"). */
  badge?: string;
  items: I[];
  labels?: Label[];
  /** A figure for each seat. Seats nobody has taken stay empty. Leave it out in a game whose seats have art of their own. */
  figures?: FigureSpot[];
  /** Where pieces that have left the table went, by piece: the seat that won the coins. For what only the new frame knows; it overrides
   * the `to` a piece had while it was here. */
  gone?: Record<string, string>;
  /** A lit line through places in order, such as a winning chain. It draws itself when it first appears and stays while the Scene has it. */
  path?: { through: Spot[]; colour?: string; width?: number };
  /** For a board of many small cells. A finger on it opens a lens over the nearest one; sliding aims and lifting chooses, so the whole board
   * fits a phone and cells may be smaller than a fingertip. */
  aim?: boolean;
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
  const key = canonicalJson(move);
  const i = legal.findIndex((m) => canonicalJson(m) === key);
  return i < 0 ? undefined : i;
};

/** Extracts speakable text from a visible label or tag by stripping decorative symbols such as `✓` and collapsing whitespace. */
export function normalizeVisibleText(text: string): string {
  return text
    .replace(/[\p{So}\p{Sk}\u2022\u00b7]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Ensures any speakable text in `tag` appears inside the accessible name (`aria-label`)
 * per WCAG 2.2 SC 2.5.3 (technique G208), leaving clean labels unchanged.
 */
export function targetAriaLabel(label: string, tag?: string): string {
  const cleanLabel = label.trim();
  const cleanTag = tag ? normalizeVisibleText(tag) : '';
  if (!cleanTag) return cleanLabel;
  if (!cleanLabel) return cleanTag;
  if (normalizeVisibleText(cleanLabel).toLowerCase().includes(cleanTag.toLowerCase())) return cleanLabel;
  return `${cleanLabel}, ${cleanTag}`;
}

/** High Contrast marks, the same in every game and both renderers: a white ring on a black halo round a legal
 * target, and a yellow one round the chosen target. Draw the halo wider and first, as its own shape. */
export const HC_MARK = { legal: '#ffffff', chosen: '#ffd400', halo: '#000000' } as const;

/** A design token from the document (tokens follow dark mode and High Contrast), for the renderers. */
export const token = (name: string): string => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
