// Hex's semantic presentation model: the rhombus board, edge goals and stones. Both renderers (through art.ts) and the mirror
// read it. Every cell is a target, legal or not, so a tap on a taken cell is explained by the shell.
import { SEAT_SHAPES, type Frame, type ToGame } from '@boardgamecommons/core';
import { formatSeat, hexLayout, indexOf, type HexLayout, type FigureSpot, type Item, type Label, type Scene } from '@boardgamecommons/presentation';

export interface HexView {
  board: { n: number; cells: (string | null)[] };
  seats: string[];
  toMove: string;
  ply: number;
  swapped: boolean;
  winner: string | null;
}
type Side = 0 | 1;

export const COLS = 'ABCDEFGHIJKLM';
export const coord = (q: number, r: number) => `${COLS[q] ?? q}${r + 1}`;

export type Thing =
  /** A socket. `offer` is whose stone would go here. */
  | (Item & { kind: 'cell'; q: number; r: number; owner: Side | null; legal: boolean; offer: Side | null })
  /** `won` stones are the chain that joined the edges. */
  | (Item & { kind: 'stone'; owner: Side; last: boolean; won: boolean })
  /** A goal edge. The board paints it; as an item, a preview can light it. `shape` is its outline within its box. */
  | (Item & { kind: 'rail'; shape: [number, number][] })
  | (Item & { kind: 'seat'; owner: Side; active: boolean });
export type HexScene = Scene<Thing> & { n: number; layout: HexLayout; radius: number; chain: string[] };

export type Edge = 'top' | 'bottom' | 'left' | 'right';

/** The two outer sides of an edge cell, as three of its corners. Pointy boards and flat ones meet their edges at different corners. */
export function edgeSides(layout: HexLayout, edge: Edge, q: number, r: number): [number, number][] {
  const c = layout.corners(q, r);
  const pointy = Math.abs(c[0][0] - c[3][0]) < 0.01;
  const at = pointy ? { top: [5, 0, 1], bottom: [2, 3, 4], left: [3, 4, 5], right: [0, 1, 2] } : { top: [4, 5, 0], bottom: [1, 2, 3], left: [2, 3, 4], right: [5, 0, 1] };
  return at[edge].map((i) => c[i]);
}

/** The line a goal rail follows, clockwise round the board. */
export function railEnds(layout: HexLayout, n: number, edge: Edge): [number, number][] {
  return Array.from({ length: n }, (_, i) => {
    const [q, r] = edge === 'top' ? [i, 0] : edge === 'bottom' ? [n - 1 - i, n - 1] : edge === 'left' ? [0, n - 1 - i] : [n - 1, i];
    const pts = edgeSides(layout, edge, q, r);
    // The corner cells are shared: each rail stops at the middle of the last side.
    if (i === n - 1) pts[2] = [(pts[1][0] + pts[2][0]) / 2, (pts[1][1] + pts[2][1]) / 2];
    return pts;
  }).flat();
}

/** A goal rail as an item: its line, and the same line pushed outwards. */
function rail(layout: HexLayout, n: number, edge: Edge, width: number): Thing {
  const line = railEnds(layout, n, edge);
  const [a, b] = [line[0], line.at(-1)!];
  const long = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const [ox, oy] = [((b[1] - a[1]) / long) * width, (-(b[0] - a[0]) / long) * width];
  const shape = [...line, ...line.map(([x, y]): [number, number] => [x + ox, y + oy]).reverse()];
  const [x, y] = [Math.min(...shape.map((p) => p[0])), Math.min(...shape.map((p) => p[1]))];
  const [w, h] = [Math.max(...shape.map((p) => p[0])) - x, Math.max(...shape.map((p) => p[1])) - y];
  return { id: `rail:${edge}`, kind: 'rail', x, y, w, h, label: '', shape: shape.map(([px, py]) => [px - x, py - y]) };
}

const NEXT = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, -1], [-1, 1]] as const;

/** The shortest joined chain between the winner's edges, for lighting up. The rules have already said who won. */
export function winningChain(v: HexView): [number, number][] {
  if (!v.winner) return [];
  const n = v.board.n;
  const vertical = v.winner === v.seats[0];
  const mine = (q: number, r: number) => q >= 0 && r >= 0 && q < n && r < n && v.board.cells[r * n + q] === v.winner;
  const from = new Map<number, number>();
  let edge: number[] = [];
  for (let i = 0; i < n; i++) {
    const [q, r] = vertical ? [i, 0] : [0, i];
    if (mine(q, r)) from.set(r * n + q, -1), edge.push(r * n + q);
  }
  while (edge.length) {
    const next: number[] = [];
    for (const at of edge) {
      const [q, r] = [at % n, Math.floor(at / n)];
      if ((vertical ? r : q) === n - 1) {
        const path: [number, number][] = [];
        for (let k = at; k !== -1; k = from.get(k)!) path.unshift([k % n, Math.floor(k / n)]);
        return path;
      }
      for (const [dq, dr] of NEXT) {
        const key = (r + dr) * n + q + dq;
        if (mine(q + dq, r + dr) && !from.has(key)) from.set(key, at), next.push(key);
      }
    }
    edge = next;
  }
  return [];
}

/** What a stone at (q, r) would join up: your stones it touches, itself, and the goal edges they reach. */
export function group(v: HexView, q: number, r: number, seat: string): string[] {
  const n = v.board.n;
  const seen = new Set([`cell:${q},${r}`]);
  const todo = [[q, r]];
  while (todo.length) {
    const [aq, ar] = todo.pop()!;
    for (const [dq, dr] of NEXT) {
      const [bq, br] = [aq + dq, ar + dr];
      const id = `cell:${bq},${br}`;
      if (bq < 0 || br < 0 || bq >= n || br >= n || seen.has(id) || v.board.cells[br * n + bq] !== seat) continue;
      seen.add(id);
      todo.push([bq, br]);
    }
  }
  // The goal edges it reaches light with it, so you see how far across you have come.
  const reached = (edge: Edge, at: number, of: number) => ([...seen].some((id) => Number(id.slice(5).split(',')[at]) === of) ? [`rail:${edge}`] : []);
  const goals = seat === v.seats[0] ? [...reached('top', 1, 0), ...reached('bottom', 1, n - 1)] : [...reached('left', 0, 0), ...reached('right', 0, n - 1)];
  return [...seen, ...goals];
}

function status(f: Frame, v: HexView): string {
  if (v.winner) return `Game over: ${formatSeat(f, v.winner)} connected ${v.winner === f.seat ? 'your' : 'their'} edges.`;
  if (f.seat !== null && f.activeSeats.includes(f.seat)) return `Your turn: join ${f.seat === v.seats[0] ? 'top to bottom' : 'left to right'} (move ${v.ply + 1}).`;
  return `Waiting for ${formatSeat(f, v.toMove)}…`;
}

export function model({ frame: f, pending }: ToGame, narrow = false): HexScene {
  const v = f.view as unknown as HexView;
  const n = v.board.n;
  const p = pending as { kind?: string; q?: number; r?: number } | null;
  const mine: Side = f.seat === v.seats[1] ? 1 : 0;
  const side = (seat: string | null | undefined): Side | null => (seat === v.seats[0] ? 0 : seat === v.seats[1] ? 1 : null);

  // Wide, the rhombus leans right and leaves two corners free; upright it leans down and leaves the same two. The seats sit there.
  const [W, H] = narrow ? [420, 690] : [1200, 700];
  // The board, its frame and its letters fill the same space at every size.
  const radius = ((narrow ? 21.6 : 35) * 13) / (n + 2);
  const half = (Math.sqrt(3) * radius) / 2;
  const span = 1.5 * (n - 1);
  const layout = hexLayout({ radius, top: narrow ? 'flat' : 'pointy', x: narrow ? (W - span * radius) / 2 : W / 2 - span * half, y: narrow ? H / 2 - span * half : H / 2 + 8 - (span / 2) * radius });

  const placed = f.log.flatMap((e) => e.events).filter((e) => e.type === 'placed' || e.type === 'swapped');
  const lastAt = placed.at(-1);
  const swap = placed.find((e) => e.type === 'swapped');
  // A swapped stone is the opening stone, moved and turned over; every other stone is known by where it lies.
  const pieceAt = (q: number, r: number) => ((swap ? swap.q === q && swap.r === r : v.ply === 1 || (placed[0]?.q === q && placed[0]?.r === r)) ? 'stone:first' : `stone:${q},${r}`);
  const swapMove = { kind: 'swap' };
  const swapIndex = indexOf(f.legalMoves, swapMove);
  const swapping = p?.kind === 'swap';
  const chain = winningChain(v).map(([q, r]) => `stone:${q},${r}`);

  const items: Thing[] = (['top', 'right', 'bottom', 'left'] as const).map((edge) => rail(layout, n, edge, radius * 0.42));
  const stones: Thing[] = [];
  const labels: Label[] = [];
  for (let r = 0; r < n; r++)
    for (let q = 0; q < n; q++) {
      const at = v.board.cells[r * n + q];
      const owner = side(at);
      const move = { kind: 'place', q, r };
      const moveIndex = indexOf(f.legalMoves, move);
      const selected = p?.kind === 'place' && p.q === q && p.r === r;
      const box = layout.box(q, r);
      // The swap rule is played on the stone it takes.
      const take = owner !== null && swapIndex !== undefined;
      items.push({
        id: `cell:${q},${r}`,
        kind: 'cell',
        ...box,
        q,
        r,
        owner,
        legal: moveIndex !== undefined,
        offer: owner === null && moveIndex !== undefined && !selected ? mine : null,
        label: take ? `Hex ${coord(q, r)}, take this stone and swap sides` : `Hex ${coord(q, r)}, ${at ? `occupied by ${formatSeat(f, at)}` : selected ? 'selected' : moveIndex !== undefined ? 'empty, legal move' : 'empty'}`,
        move: take ? swapMove : move,
        moveIndex: take ? swapIndex : moveIndex,
        about: take ? 'Taking this stone swaps your sides.' : owner !== null ? 'Stones never move.' : 'A stone here joins your stones on the six cells around it.',
        selected: take ? swapping : selected,
        short: coord(q, r),
        dropTarget: owner === null && moveIndex !== undefined,
        brings: owner === null && moveIndex !== undefined ? 'supply' : undefined,
        preview: owner === null && (moveIndex !== undefined || selected) ? { light: group(v, q, r, v.seats[mine]) } : undefined,
        data: { cell: `${q},${r}` },
      });
      const shown = owner ?? (selected ? mine : null);
      if (shown === null) continue;
      const [cx, cy] = layout.centre(q, r);
      const id = `stone:${q},${r}`;
      const s = radius * 1.5;
      stones.push({
        id,
        piece: owner === null ? id : pieceAt(q, r),
        from: `seat:${shown}`,
        kind: 'stone',
        stuff: 'stone',
        x: cx - s / 2,
        y: cy - s / 2,
        w: s,
        h: s,
        label: '',
        owner: shown,
        side: String(shown),
        selected: owner === null || (take && swapping),
        raise: 8,
        last: owner !== null && lastAt?.q === q && lastAt?.r === r && !v.winner,
        won: chain.includes(id),
      });
      if (take) labels.push({ id: 'swap', x: cx, y: cy - radius * 1.28, text: '⇄ Swap', size: narrow ? 14 : 17, look: 'badge' });
    }

  // Coordinates along the free sides, as the move log names them.
  if (!narrow)
    for (let i = 0; i < n; i++) {
      const [tx, ty] = layout.centre(i, 0);
      const [lx, ly] = layout.centre(0, i);
      labels.push({ id: `col:${i}`, x: tx + half * 0.55, y: ty - radius * 2.08, text: COLS[i], size: 14 }, { id: `row:${i}`, x: lx - half * 3, y: ly - radius * 0.35, text: String(i + 1), size: 14 });
    }

  // Top right belongs to the opponent and bottom left to you, the two corners the board leaves free.
  const plate = narrow ? { w: 168, h: 74 } : { w: 232, h: 104 };
  const stand = narrow ? 84 : 132;
  const figures: FigureSpot[] = [];
  v.seats.forEach((seat, i) => {
    const owner = i as Side;
    const you = f.seat === null ? owner === 0 : owner === mine;
    const [x, y] = you ? [narrow ? 10 : 34, H - plate.h - (narrow ? 14 : 40)] : [W - plate.w - (narrow ? 10 : 34), narrow ? 14 : 150];
    // Each player stands at the right of their plate, on its top edge where there is room: left of that is where your stones wait. On a phone
    // you stand beside your plate, and your opponent below theirs, in the corners the board leaves free.
    const feet = !narrow ? { x: x + plate.w - stand / 2, y: y - 4 } : you ? { x: x + plate.w + 38, y: H - 12 } : { x: x + plate.w - stand / 2, y: y + plate.h + 88 };
    figures.push({ seat, ...feet, size: narrow && you ? 72 : stand, tone: COLOURS.table.stone[owner] });
    const goal = owner === 0 ? 'Top to bottom' : 'Left to right';
    const name = formatSeat(f, seat);
    items.push({ id: `seat:${i}`, kind: 'seat', x, y, ...plate, owner, active: !v.winner && f.activeSeats.includes(seat), label: `${SEAT_SHAPES[i]} ${name}: connects ${owner === 0 ? 'top ↔ bottom' : 'left ↔ right'}` });
    const tx = x + (narrow ? 50 : 92);
    labels.push(
      { id: `name:${i}`, x: tx, y: y + plate.h * 0.34, text: name, size: narrow ? 15 : 23, align: 'start', look: 'strong', fit: x + plate.w - tx - 6 },
      { id: `goal:${i}`, x: narrow ? x + 10 : tx, y: y + plate.h * 0.72, text: goal, size: narrow ? 13 : 16, align: 'start', fit: x + plate.w - (narrow ? x + 10 : tx) - 6, short: owner === 0 ? '↕' : '↔' },
    );
  });

  // Your stones, in a heap by your name. Any of them can be picked up.
  if (f.seat !== null && !v.winner) {
    // Up to the room beside your figure: a small board has bigger stones.
    const size = Math.min(radius * 1.5 * (narrow ? 1.5 : 1.25), (plate.w - (narrow ? 0 : stand)) * (narrow ? 0.3 : 0.6));
    const [x, y] = [narrow ? 10 : 34, H - plate.h - (narrow ? 14 : 40)];
    const yours = f.activeSeats.includes(f.seat);
    for (const [id, dx, dy] of [['heap:0', 1.02, 0.12], ['heap:1', 0.5, -0.62], ['supply', 0, 0]] as const)
      stones.push({ id, kind: 'stone', x: x + (narrow ? 0.3 + dx : dx * 0.9) * size, y: y + (dy - 1.25) * size, w: size, h: size, label: '', owner: mine, last: false, won: false, stuff: 'stone', draggable: yours });
  }

  return {
    width: W,
    height: H,
    status: status(f, v),
    confirmLabel: swapping ? 'Swap sides' : p?.kind === 'place' ? `Place ${coord(p.q!, p.r!)}` : undefined,
    items: [...items, ...stones],
    labels,
    figures,
    n,
    layout,
    radius,
    chain,
    path: chain.length ? { through: chain, colour: '#ffd873', width: radius * 0.3 } : undefined,
    aim: true,
  };
}

export interface RailMarker {
  owner: Side;
  edge: 'top' | 'bottom' | 'left' | 'right';
  q: number;
  r: number;
}

/** Each goal edge carries its owner's shape at three places, so an edge never depends on colour. */
export function railMarkers(n: number): RailMarker[] {
  return [1, (n - 1) / 2, n - 2].flatMap((i) => [
    { owner: 0 as const, edge: 'top' as const, q: i, r: 0 },
    { owner: 0 as const, edge: 'bottom' as const, q: i, r: n - 1 },
    { owner: 1 as const, edge: 'left' as const, q: 0, r: i },
    { owner: 1 as const, edge: 'right' as const, q: n - 1, r: i },
  ]);
}

/** The stone, rail and board colours of each display. Stones differ from the board by 3:1 and carry their owner's shape. */
export const COLOURS = {
  table: { board: '#303a45', cell: '#1f262e', stone: ['#4893ea', '#e0654a'], ink: '#ffffff' },
  light: { board: '#ffffff', cell: '#ffffff', stone: ['#0b4a94', '#9a1f12'], ink: '#ffffff' },
  dark: { board: '#000000', cell: '#000000', stone: ['#8cc4ff', '#ffa08c'], ink: '#000000' },
} as const;
