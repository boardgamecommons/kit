// Terraces' semantic presentation model: the 6x6 garden, your tiles and the bed each placement would join.
// The PixiJS stage (draw.ts), the Compatibility renderer (compat.tsx) and the mirror read it. Which tile you are
// about to place is a local choice (`local`), not a move, until you tap a square.
import type { Frame, ToGame } from '@boardgamecommons/core';
import { indexOf, type Item, type Scene } from '@boardgamecommons/presentation';

export type TileKind = 'herb' | 'bloom' | 'vine' | 'pond';
export const KIND_LABEL: Record<TileKind, string> = { herb: 'Herb', bloom: 'Bloom', vine: 'Vine', pond: 'Pond' };

interface View {
  board: { w: number; h: number; cells: (TileKind | null)[] };
  scores: Record<string, number>;
  turn: string | null;
  phase: 'place' | 'draw';
  bag: number;
  handSizes: Record<string, number>;
  hand: { tile: string; kind: TileKind }[];
}

export type Thing =
  | (Item & { kind: 'cell'; tile: TileKind | null; ghost: TileKind | null; points: number | null; legal: boolean })
  | (Item & { kind: 'tile'; tile: TileKind; chosen: boolean });
export type GardenScene = Scene<Thing> & { drawMove: { kind: 'draw' }; drawIndex?: number; drawSelected: boolean; bag: number; mine: boolean };

export function seatLabel(f: Frame, seat: string): string {
  if (f.seat === seat) return `${seat} (You)`;
  return f.bots.includes(seat) ? `${seat} (Bot)` : seat;
}

/** Points for placing `kind` at (x, y): the size of the same-kind bed it joins, itself included. */
function bed(board: View['board'], x: number, y: number, kind: TileKind): number {
  const seen = new Set([y * board.w + x]);
  const todo: [number, number][] = [[x, y]];
  while (todo.length) {
    const [cx, cy] = todo.pop()!;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = cx + dx;
      const ny = cy + dy;
      const i = ny * board.w + nx;
      if (nx < 0 || ny < 0 || nx >= board.w || ny >= board.h || seen.has(i) || board.cells[i] !== kind) continue;
      seen.add(i);
      todo.push([nx, ny]);
    }
  }
  return seen.size;
}

function status(f: Frame, v: View, chosen: TileKind | null): string {
  if (f.outcome) return `Game over: ${f.outcome.winners.map((w) => seatLabel(f, w)).join(' and ')} won.`;
  if (f.seat !== null && f.activeSeats.includes(f.seat)) {
    if (v.phase === 'draw') return v.bag > 0 ? 'Your turn: draw a tile to end your turn.' : 'Your turn: the bag is empty, so end your turn.';
    return chosen ? `Your turn: place your ${KIND_LABEL[chosen]} on a lit square.` : 'Your turn: choose a tile to place.';
  }
  return v.turn ? `Waiting for ${seatLabel(f, v.turn)}…` : 'Watching.';
}

export function model({ frame: f, pending }: ToGame, narrow: boolean, local: string | null): GardenScene {
  const v = f.view as unknown as View;
  const p = pending as { kind?: string; tile?: string; x?: number; y?: number } | null;
  const held = (t: string | null | undefined) => (t && v.hand.some((h) => h.tile === t) ? t : null);
  // The tile you tapped, else the one a pending placement uses, else your first.
  const tile = held(local) ?? held(p?.kind === 'place' ? p.tile : null) ?? v.hand[0]?.tile ?? null;
  const chosen = v.hand.find((h) => h.tile === tile)?.kind ?? null;

  const [W, H, size, ox, oy] = narrow ? [420, 600, 64, 18, 18] : [960, 600, 88, 36, 36];
  const items: Thing[] = [];
  for (let y = 0; y < v.board.h; y++)
    for (let x = 0; x < v.board.w; x++) {
      const at = v.board.cells[y * v.board.w + x];
      const move = { kind: 'place', tile: tile ?? '', x, y };
      const moveIndex = tile ? indexOf(f.legalMoves, move) : undefined;
      const selected = p?.kind === 'place' && p.x === x && p.y === y;
      const points = !at && chosen && (moveIndex !== undefined || selected) ? bed(v.board, x, y, chosen) : null;
      const where = `Row ${y + 1}, Column ${x + 1}`;
      items.push({
        id: `cell:${x},${y}`,
        kind: 'cell',
        x: ox + x * size,
        y: oy + y * size,
        w: size,
        h: size,
        label: at ? `${where}, ${KIND_LABEL[at]}` : selected && chosen ? `${where}, selected for ${KIND_LABEL[chosen]}, scores ${points}` : points !== null && chosen ? `${where}, empty, place ${KIND_LABEL[chosen]} for ${points} point${points === 1 ? '' : 's'}` : `${where}, empty`,
        move,
        moveIndex,
        selected,
        tile: at,
        ghost: selected && !at ? chosen : null,
        points,
        legal: moveIndex !== undefined,
        data: { cell: `${x},${y}` },
      });
    }

  const t = narrow ? { w: 96, h: 96, x0: 18, y0: oy + 6 * size + 24, dx: 108, dy: 0 } : { w: 120, h: 120, x0: ox + 6 * size + 60, y0: 60, dx: 0, dy: 140 };
  v.hand.forEach((h, i) =>
    items.push({
      id: `tile:${h.tile}`,
      kind: 'tile',
      x: t.x0 + i * t.dx,
      y: t.y0 + i * t.dy,
      w: t.w,
      h: t.h,
      label: `${KIND_LABEL[h.kind]} tile${h.tile === tile ? ', chosen' : ''}`,
      select: h.tile,
      selected: h.tile === tile,
      tile: h.kind,
      chosen: h.tile === tile,
      data: { tile: h.tile },
    }),
  );

  const drawMove = { kind: 'draw' } as const;
  return {
    width: W,
    height: H,
    status: status(f, v, chosen),
    items,
    drawMove,
    drawIndex: indexOf(f.legalMoves, drawMove),
    drawSelected: JSON.stringify(pending) === JSON.stringify(drawMove),
    bag: v.bag,
    mine: f.seat !== null && f.activeSeats.includes(f.seat),
  };
}

/** Each kind pairs a colour with a motif, so no kind depends on colour alone. */
export const KIND_COLOUR: Record<TileKind, string> = { herb: '#4f8a3c', bloom: '#c2457a', vine: '#6b4fa0', pond: '#2f7fb8' };
