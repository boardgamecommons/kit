// Hex's semantic presentation model: the rhombus board, edge goals and stones, read by the PixiJS stage
// (draw.ts), the Compatibility renderer (compat.tsx) and the mirror. Every cell is a target, legal or not, so a
// tap on a taken cell is explained by the shell.
import type { Frame, Json, ToGame } from '@boardgamecommons/core';
import { indexOf, token, type Item, type Scene } from '@boardgamecommons/presentation';

export interface HexView {
  board: { n: number; cells: (string | null)[] };
  seats: string[];
  toMove: string;
  ply: number;
  swapped: boolean;
  winner: string | null;
}

export const R = 27;
export const COL = Math.sqrt(3) * R;
const ORIGIN = { x: 74, y: 60 };
export const COLS = 'ABCDEFGHIJK';

export type Cell = Item & { kind: 'cell'; q: number; r: number; cx: number; cy: number; owner: 0 | 1 | null; legal: boolean; preview: 0 | 1 | null };
export type HexScene = Scene<Cell> & { n: number; seats: string[]; mine: 0 | 1; winner: string | null; swapMove: Json; swapIndex?: number; swapSelected: boolean };

export const centre = (q: number, r: number): [number, number] => [ORIGIN.x + (q + r * 0.5) * COL, ORIGIN.y + r * 1.5 * R];
export const coord = (q: number, r: number) => `${COLS[q] ?? q}${r + 1}`;

export function seatLabel(f: Frame, seat: string): string {
  if (f.seat === seat) return `${seat} (You)`;
  return f.bots.includes(seat) ? `${seat} (Bot)` : seat;
}

function status(f: Frame, v: HexView): string {
  if (v.winner) return `Game over: ${seatLabel(f, v.winner)} connected their edges.`;
  if (f.seat !== null && f.activeSeats.includes(f.seat)) return `Your turn: choose an empty hex (move ${v.ply + 1}).`;
  return `Waiting for ${seatLabel(f, v.toMove)}…`;
}

export function model({ frame: f, pending }: ToGame): HexScene {
  const v = f.view as unknown as HexView;
  const n = v.board.n;
  const key = pending === null ? null : JSON.stringify(pending);
  const mine: 0 | 1 = f.seat === v.seats[1] ? 1 : 0;
  const items: Cell[] = [];
  for (let r = 0; r < n; r++)
    for (let q = 0; q < n; q++) {
      const at = v.board.cells[r * n + q];
      const owner = at === v.seats[0] ? 0 : at === v.seats[1] ? 1 : null;
      const move = { kind: 'place', q, r };
      const moveIndex = indexOf(f.legalMoves, move);
      const selected = key === JSON.stringify(move);
      const [cx, cy] = centre(q, r);
      items.push({
        id: `cell:${q},${r}`,
        kind: 'cell',
        // Targets tile the board: one column pitch wide and one row pitch tall, centred on the hex.
        x: cx - COL / 2,
        y: cy - 0.75 * R,
        w: COL,
        h: 1.5 * R,
        cx,
        cy,
        q,
        r,
        owner,
        legal: moveIndex !== undefined,
        preview: selected && owner === null ? mine : null,
        label: `Hex ${coord(q, r)}, ${at ? `occupied by ${at}` : selected ? 'selected' : moveIndex !== undefined ? 'empty, legal move' : 'empty'}`,
        move,
        moveIndex,
        selected,
        data: { cell: `${q},${r}` },
      });
    }
  const swapMove = { kind: 'swap' };
  return {
    width: 852,
    height: 532,
    // 1.5 R row pitch at 44 px: the board's width when every cell is a full touch target.
    minWidth: Math.ceil((852 * 44) / (1.5 * R)),
    status: status(f, v),
    items,
    n,
    seats: v.seats,
    mine,
    winner: v.winner,
    swapMove,
    swapIndex: indexOf(f.legalMoves, swapMove),
    swapSelected: key === JSON.stringify(swapMove),
  };
}

export type TokenReader = (name: string) => string;

const readDocToken: TokenReader = (name) => (typeof document === 'undefined' ? '' : token(name));

/** Parses #rgb, #rrggbb, or rgb(r, g, b) into 0..255 RGB channels. */
export function parseColour(colour: string): [number, number, number] | null {
  const s = colour.trim();
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(s);
  if (hex) {
    const h = hex[1];
    if (h.length === 3) return [parseInt(h[0] + h[0], 16), parseInt(h[1] + h[1], 16), parseInt(h[2] + h[2], 16)];
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  }
  const rgb = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(s);
  if (rgb) return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])];
  return null;
}

/** WCAG 2.2 relative luminance in [0, 1]. */
export function relativeLuminance(colour: string): number {
  const rgb = parseColour(colour);
  if (!rgb) return 0;
  const [r, g, b] = rgb.map((v) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG 2.2 contrast ratio in [1, 21]. */
export function contrastRatio(a: string, b: string): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** Picks black or white ink with the higher contrast against `background`. */
export function pickInk(background: string): '#000000' | '#ffffff' {
  return contrastRatio('#000000', background) >= contrastRatio('#ffffff', background) ? '#000000' : '#ffffff';
}

export interface BoardPalette {
  dark: boolean;
  highContrast: boolean;
  board: string;
  boardStart: string;
  boardEnd: string;
  cellLegal: string;
  cell: string;
  cellSelected: string;
  cellStroke: string;
  cellSelectedStroke: string;
  label: string;
  legalDot: string;
  seat: readonly [string, string];
  stoneMark: readonly ['#000000' | '#ffffff', '#000000' | '#ffffff'];
  stoneStroke: string;
}

/** A seat's stone colour. Shared by both renderers, so it lives here, not in draw.ts. */
export const seatColour = (i: number, readToken: TokenReader = readDocToken) => readToken(`--bgc-seat-${i}`) || (i ? '#a3221b' : '#1f5fa8');

/** Theme-paired colours for both Hex renderers, read from Kit's shared CSS tokens. */
export function boardPalette(readToken: TokenReader = readDocToken, contrast = false): BoardPalette {
  const bg = readToken('--bgc-bg') || '#f6f4ef';
  const surface = readToken('--bgc-surface') || '#ffffff';
  const dark = relativeLuminance(bg) < 0.2;
  const ink = readToken('--bgc-ink') || (dark ? '#f1eee8' : '#1d1b18');
  const line = readToken('--bgc-line') || (dark ? '#4a4f57' : '#c9c2b6');
  const seat0 = seatColour(0, readToken);
  const seat1 = seatColour(1, readToken);
  const focus = readToken('--bgc-focus') || (dark ? '#f0a35e' : '#b4500f');
  const legal = readToken('--bgc-legal') || (dark ? '#7fd29b' : '#1d6b3a');

  const highContrast =
    contrast ||
    (contrastRatio(bg, ink) >= 20 && contrastRatio(bg, line) >= 20);

  const board = bg;
  const boardStart = highContrast ? bg : dark ? '#22252a' : '#faf8f4';
  const boardEnd = highContrast ? bg : dark ? '#14171b' : '#ede9e0';

  const cellLegal = highContrast ? surface : dark ? '#3a424d' : surface;
  const cell = highContrast ? (dark ? '#141414' : '#f0f0f0') : dark ? '#2c323a' : '#e8e4dc';
  const cellSelected = highContrast ? surface : dark ? '#4a4030' : '#f6e7c8';

  const cellStroke =
    contrastRatio(line, cellLegal) >= 3 && contrastRatio(line, cell) >= 3
      ? line
      : dark
        ? '#929ead'
        : '#6b655c';

  const cellSelectedStroke =
    contrastRatio(focus, cellSelected) >= 3 && contrastRatio(focus, board) >= 3
      ? focus
      : pickInk(cellSelected);

  const label = contrastRatio(ink, board) >= 4.5 ? ink : pickInk(board);
  const legalDot = contrastRatio(legal, cellLegal) >= 3 ? legal : pickInk(cellLegal);

  return {
    dark,
    highContrast,
    board,
    boardStart,
    boardEnd,
    cellLegal,
    cell,
    cellSelected,
    cellStroke,
    cellSelectedStroke,
    label,
    legalDot,
    seat: [seat0, seat1] as const,
    stoneMark: [pickInk(seat0), pickInk(seat1)] as const,
    stoneStroke: highContrast ? ink : dark ? '#0d0f12' : '#1d1b18',
  };
}

export interface RailSegment {
  seat: 0 | 1;
  edge: 'top' | 'bottom' | 'left' | 'right';
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface RailMarker {
  seat: 0 | 1;
  edge: 'top' | 'bottom' | 'left' | 'right';
  shape: 'circle' | 'square';
  x: number;
  y: number;
}

/** Shared geometry for the four edge goal rails and their non-colour shape markers. */
export function railGeometry(n: number): { rails: RailSegment[]; markers: RailMarker[] } {
  const half = (Math.sqrt(3) * R) / 2;
  const [tl, tr, bl, br] = [centre(0, 0), centre(n - 1, 0), centre(0, n - 1), centre(n - 1, n - 1)];
  const rails: RailSegment[] = [
    { seat: 0, edge: 'top', x1: tl[0] - 18, y1: tl[1] - R - 11, x2: tr[0] + 18, y2: tr[1] - R - 11 },
    { seat: 0, edge: 'bottom', x1: bl[0] - 18, y1: bl[1] + R + 11, x2: br[0] + 18, y2: br[1] + R + 11 },
    { seat: 1, edge: 'left', x1: tl[0] - half - 14, y1: tl[1] - 12, x2: bl[0] - half - 14, y2: bl[1] + 12 },
    { seat: 1, edge: 'right', x1: tr[0] + half + 14, y1: tr[1] - 12, x2: br[0] + half + 14, y2: br[1] + 12 },
  ];
  const stops = [0, 0.5, 1];
  const markers: RailMarker[] = rails.flatMap((r) =>
    stops.map((t) => ({
      seat: r.seat,
      edge: r.edge,
      shape: r.seat === 0 ? 'circle' : 'square',
      x: r.x1 + (r.x2 - r.x1) * t,
      y: r.y1 + (r.y2 - r.y1) * t,
    })),
  );
  return { rails, markers };
}
