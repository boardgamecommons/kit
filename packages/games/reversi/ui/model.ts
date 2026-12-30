// Reversi's semantic presentation model: the squares, the discs and the two players. Both renderers (through art.ts) and the mirror read it.
import { SEAT_SHAPES, type Frame, type Json, type ToGame } from '@boardgamecommons/core';
import { formatSeat, heapSpots, squareBoard, type FigureSpot, type Item, type Label, type Scene, type SquareBoard } from '@boardgamecommons/presentation';
import { cellsOf, flips, N, type Side } from '../src/board.ts';
import type { State } from '../src/index.ts';

/** A square's name: a to h from the left, 1 to 8 from the top. */
export const coord = (x: number, y: number) => `${'abcdefgh'[x]}${y + 1}`;

export type Thing =
  /** A square. `offer` is the side that may play here. */
  | (Item & { kind: 'square'; offer: Side | null; disc: Side | 0 })
  | (Item & { kind: 'disc'; up: Side; last: boolean })
  | (Item & { kind: 'seat'; owner: Side; active: boolean });
export type ReversiScene = Scene<Thing> & { board: SquareBoard };

const NAMES = ['', 'Black', 'White'];

function status(f: Frame, v: State, skipped: boolean): string {
  if (f.outcome) return f.outcome.winners.length === 1 ? `Game over: ${formatSeat(f, f.outcome.winners[0])} won.` : 'Game over: a draw.';
  const yours = f.seat !== null && f.activeSeats.includes(f.seat);
  if (!yours) return skipped && f.seat !== null ? `You have no move. ${formatSeat(f, v.toMove!)} plays again…` : `Waiting for ${formatSeat(f, v.toMove!)}…`;
  return `${skipped ? 'They have no move. ' : ''}Your turn: place a ${f.seat === v.seats[0] ? 'black' : 'white'} disc.`;
}

export function model({ frame: f, pending }: ToGame, narrow = false): ReversiScene {
  const v = f.view as unknown as State;
  const p = pending as { x: number; y: number } | null;
  const mine: Side = f.seat === v.seats[1] ? 2 : 1;
  const cells = cellsOf(v.board, v.seats);
  const yours = f.seat !== null && f.activeSeats.includes(f.seat);
  const b = squareBoard({ n: N, narrow, on: 'squares', rim: narrow ? 6 : 30 });
  const legal = new Map(f.legalMoves.map((m, i) => [`${(m as { x: number }).x},${(m as { y: number }).y}`, i]));
  const lastTurn = [...f.log].reverse().find((e) => e.events.some((ev) => ev.type === 'placed'))?.events ?? [];
  const lastMove = lastTurn.find((ev) => ev.type === 'placed');
  const skipped = lastTurn.some((ev) => ev.type === 'skipped');
  const size = b.cell * 0.86;

  const squares: Thing[] = [];
  const discs: Thing[] = [];
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      const i = y * N + x;
      const at = cells[i] as Side | 0;
      const move: Json = { kind: 'place', x, y };
      const moveIndex = legal.get(`${x},${y}`);
      const selected = p !== null && p.x === x && p.y === y;
      const open = moveIndex !== undefined;
      const turned = open || (selected && !at) ? flips(cells, i, mine) : [];
      squares.push({
        id: `square:${x},${y}`,
        kind: 'square',
        ...b.box(x, y),
        label: `${coord(x, y)}, ${at ? NAMES[at] : selected ? 'selected' : open ? `turns ${turned.length}` : 'empty'}`,
        move,
        moveIndex,
        about: at ? 'Discs stay where they are, and only turn over.' : 'A disc has to trap a line of the other colour.',
        selected,
        raise: 0,
        short: coord(x, y),
        dropTarget: open,
        brings: open ? 'supply' : undefined,
        preview: turned.length ? { light: [i, ...turned].map((j) => `square:${j % N},${Math.floor(j / N)}`), value: `+${turned.length}` } : undefined,
        data: { square: `${x},${y}` },
        offer: open && !selected ? mine : null,
        disc: at,
      });
      const up = at || (selected ? mine : 0);
      if (!up) continue;
      const [cx, cy] = b.centre(x, y);
      const last = lastMove?.x === x && lastMove?.y === y;
      discs.push({
        id: `disc:${x},${y}`,
        kind: 'disc',
        stuff: 'stone',
        from: last || !at ? `seat:${up - 1}` : undefined,
        x: cx - size / 2,
        y: cy - size / 2,
        w: size,
        h: size,
        label: '',
        side: NAMES[up],
        up: up as Side,
        last: at !== 0 && last,
        selected,
        raise: 6,
      });
    }

  const labels: Label[] = [];
  if (!narrow)
    for (let k = 0; k < N; k++) {
      const colour = '#f0dfc0';
      labels.push({ id: `col:${k}`, x: b.centre(k, 0)[0], y: b.y - 15, text: coord(k, 0)[0], size: 16, colour }, { id: `row:${k}`, x: b.x - 15, y: b.centre(0, k)[1], text: String(k + 1), size: 16, colour });
    }

  const figures: FigureSpot[] = [];
  const seats: Thing[] = v.seats.map((seat, i) => {
    const side = (i + 1) as Side;
    const { feet, ...plate } = b.plates[(f.seat === null ? side === 1 : side === mine) ? 'you' : 'rival'];
    figures.push({ seat, ...feet, tone: side === 1 ? '#3b4048' : '#d9d2c2' });
    const name = formatSeat(f, seat);
    const count = cells.reduce((sum, c) => sum + Number(c === side), 0);
    const tx = plate.x + (narrow ? 50 : 72);
    labels.push(
      { id: `name:${i}`, x: tx, y: plate.y + plate.h / 2, text: name, size: narrow ? 15 : 21, align: 'start', look: 'strong', fit: plate.w - (tx - plate.x) - (narrow ? 44 : 56) },
      { id: `count:${i}`, x: plate.x + plate.w - 14, y: plate.y + plate.h / 2, text: String(count), size: narrow ? 24 : 32, align: 'end', look: 'strong' },
    );
    return { id: `seat:${i}`, kind: 'seat', ...plate, owner: side, active: f.activeSeats.includes(seat), label: `${SEAT_SHAPES[i]} ${name}: ${NAMES[side]}, ${count} discs` };
  });

  const heap: Thing[] = f.seat !== null && !f.outcome ? heapSpots(b).map((spot) => ({ ...spot, kind: 'disc', label: '', side: NAMES[mine], up: mine, last: false, stuff: 'stone', draggable: yours && spot.id === 'supply' })) : [];

  return {
    width: b.width,
    height: b.height,
    status: status(f, v, skipped),
    confirmLabel: p ? `Place ${coord(p.x, p.y)}` : undefined,
    items: [...squares, ...seats, ...discs, ...heap],
    labels,
    figures,
    aim: true,
    board: b,
  };
}

/** Discs keep 3:1 against the board, or carry an outline that does. */
export const COLOURS = {
  table: { board: '#1f6b4c', line: '#0c2c1f', disc: ['#1b1e22', '#f5efe2'], ring: ['#c9d1d9', '#6b5a35'] },
  light: { board: '#ffffff', line: '#000000', disc: ['#000000', '#ffffff'], ring: ['#ffffff', '#000000'] },
  dark: { board: '#000000', line: '#ffffff', disc: ['#000000', '#ffffff'], ring: ['#ffffff', '#000000'] },
} as const;
