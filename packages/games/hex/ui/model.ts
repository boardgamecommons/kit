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

/** A seat's stone colour. Shared by both renderers, so it lives here, not in draw.ts. */
export const seatColour = (i: number) => token(`--bgc-seat-${i}`) || (i ? '#a3221b' : '#1f5fa8');
