// Go's semantic presentation model: the board and its points, stones, the count, and what is done beside the board. Both renderers (through
// art.ts) and the mirror read it. On a phone a large board is played in two steps: a tap brings that part up close with a stone waiting on
// the nearest point, where every point is a fingertip wide.
import { SEAT_SHAPES, type Frame, type Json, type ToGame } from '@boardgamecommons/core';
import { closer, formatSeat, heapSpots, lookAt, looking, squareBoard, type FigureSpot, type Item, type Label, type Reach, type Scene, type SquareBoard } from '@boardgamecommons/presentation';
import { cellsOf, coord, neighbours, read, stars, type Position, type Side } from '../src/board.ts';
import type { View } from '../src/index.ts';

/** Komi and scores as players read them. */
export const points = (v: number) => (Number.isInteger(v) ? String(v) : `${Math.floor(v) || ''}½`);

export type Thing =
  /** A point. `offer` is whose stone would go here; `owner` is whose it is in the count. */
  | (Item & { kind: 'point'; offer: Side | null; owner: Side | 0; stone: Side | 0 })
  | (Item & { kind: 'stone'; side2: Side; last: boolean; dead: boolean; owner: Side | 0 })
  | (Item & { kind: 'seat'; owner: Side; active: boolean })
  /** Something done beside the board: pass, agree or play on. */
  | (Item & { kind: 'tag'; can: boolean })
  /** The whole board, small. */
  | (Item & { kind: 'map'; stones: string; n: number; part: { x: number; y: number; shown: number } });
export type GoScene = Scene<Thing> & { n: number; board: SquareBoard; dots: number[] };

const NAMES = ['', 'Black', 'White'];
const CELLS = '.XO';

/** What a stone at `i` would do: the points its chain would hold, and the stones it would take. */
function effect(p: Position, i: number, side: Side): { joins: number[]; takes: number[] } {
  const next = neighbours(p.n);
  const chains = new Set<number>();
  for (let d = i * 4; d < i * 4 + 4; d++) if (next[d] >= 0 && p.chain[next[d]] >= 0) chains.add(p.chain[next[d]]);
  const of = (test: (c: Position['chains'][number]) => boolean) => [...chains].map((id) => p.chains[id]).filter(test).flatMap((c) => c.stones);
  return { joins: [i, ...of((c) => c.side === side)], takes: of((c) => c.side !== side && c.liberties === 1) };
}

function status(f: Frame, v: View, look: boolean): string {
  if (v.phase === 'over') {
    const [winner] = f.outcome?.winners ?? [];
    return winner ? `Game over: ${formatSeat(f, winner)} won.` : 'Game over.';
  }
  const yours = f.seat !== null && f.activeSeats.includes(f.seat);
  if (v.phase === 'count') return yours ? 'Tap the dead stones, then agree.' : f.seat === null ? 'Counting.' : 'Waiting for the other player to agree…';
  if (!yours) return `Waiting for ${formatSeat(f, v.toMove)}…`;
  const passed = v.passes > 0 ? 'They passed. ' : '';
  return `${passed}Your turn: ${look ? 'choose the point' : `place a ${f.seat === v.seats[0] ? 'black' : 'white'} stone`}.`;
}

export function model({ frame: f, pending }: ToGame, narrow = false, local: string | null = null, extra?: unknown): GoScene {
  const v = f.view as unknown as View;
  const n = v.board.w;
  const p = pending as { kind?: string; x?: number; y?: number } | null;
  const mine: Side = f.seat === v.seats[1] ? 2 : 1;
  const cells = cellsOf(v.board, v.seats);
  const position = read(cells, n);
  const yours = f.seat !== null && f.activeSeats.includes(f.seat);
  const counting = v.phase !== 'play';
  const reach = (extra ?? null) as Reach;

  // The closer look. It is offered while there is a stone to place, on a board too fine for a finger.
  const seen = looking(local, f.seq);
  const near = (x: number, y: number) => (n > 9 ? closer({ n, narrow, on: 'crossings', reach, x, y }) : null);
  const close = seen && near(seen.x, seen.y);
  const fine = yours && !close && near(0, 0) !== null;
  const b = squareBoard({ n, narrow, on: 'crossings', close });

  const legal = new Map<string, number>();
  f.legalMoves.forEach((m, i) => {
    const { kind, x, y } = m as { kind: string; x?: number; y?: number };
    legal.set(x === undefined ? kind : `${kind}:${x},${y}`, i);
  });
  const lastMove = [...f.log].reverse().find((e) => e.events.some((ev) => ['placed', 'passed'].includes(ev.type)))?.events.find((ev) => ev.type === 'placed');
  const dead = new Set(v.dead);
  const size = b.cell * 0.96;

  const spaces: Thing[] = [];
  const stones: Thing[] = [];
  const gone: Record<string, string> = {};
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const i = y * n + x;
      const at = cells[i] as Side | 0;
      if (!at && lastMove && Number(lastMove.taken) > 0) gone[`stone:${x},${y}`] = `seat:${v.seats.indexOf(String(lastMove.seat))}`;
      if (!b.shows(x, y)) continue;
      const name = coord(n, x, y);
      // A mark covers a whole chain, which the rules know by its first stone.
      const first = at ? position.chains[position.chain[i]].stones[0] : 0;
      const marking = counting && at !== 0;
      const move: Json = marking ? { kind: 'mark', x: first % n, y: Math.floor(first / n) } : { kind: 'place', x, y };
      const moveIndex = legal.get(marking ? `mark:${first % n},${Math.floor(first / n)}` : `place:${x},${y}`);
      const selected = p?.kind === 'place' ? p.x === x && p.y === y : p?.kind === 'mark' && marking && p.x === first % n && p.y === Math.floor(first / n);
      const owner = (v.area?.[i] ? v.seats.indexOf(v.area[i]!) + 1 : 0) as Side | 0;
      const open = !counting && !at && moveIndex !== undefined;
      const does = open || (selected && !marking) ? effect(position, i, mine) : null;
      const box = b.box(x, y);
      const what = at
        ? `${NAMES[at]}${dead.has(i) ? ', marked dead' : ''}${marking && yours ? (dead.has(i) ? ', mark as alive' : ', mark as dead') : ''}`
        : selected ? 'selected'
        : counting ? (owner ? `${NAMES[owner]}’s point` : 'nobody’s point')
        : open ? `empty${does!.takes.length ? `, takes ${does!.takes.length}` : ''}` : 'empty';
      spaces.push({
        id: `point:${x},${y}`,
        kind: 'point',
        ...box,
        label: `${name}, ${what}`,
        // In the count only stones can be tapped.
        move: counting && !marking ? undefined : move,
        moveIndex,
        select: fine && open ? lookAt(f.seq, x, y) : undefined,
        about: marking ? 'Dead stones come off before the count.' : at ? 'Stones never move.' : 'A stone needs an empty point beside its group.',
        selected,
        pressed: marking && dead.has(i),
        raise: 0,
        short: name,
        dropTarget: open,
        brings: open ? 'supply' : undefined,
        preview: does && does.joins.length + does.takes.length > 1 ? { light: [...does.joins, ...does.takes].map((j) => `point:${j % n},${Math.floor(j / n)}`), value: does.takes.length ? `+${does.takes.length}` : undefined } : undefined,
        data: { point: `${x},${y}` },
        offer: open && !selected ? mine : null,
        owner: counting && !at ? owner : 0,
        stone: at,
      });
      const shown = at || (selected && !marking ? mine : 0);
      if (!shown) continue;
      const [cx, cy] = b.centre(x, y);
      const last = at !== 0 && !counting && lastMove?.x === x && lastMove?.y === y;
      stones.push({
        id: `stone:${x},${y}`,
        kind: 'stone',
        stuff: 'stone',
        from: last || !at ? `seat:${shown - 1}` : undefined,
        x: cx - size / 2,
        y: cy - size / 2,
        w: size,
        h: size,
        label: '',
        side2: shown as Side,
        last,
        dead: dead.has(i),
        owner: dead.has(i) ? owner : 0,
        selected,
        raise: 5,
      });
    }

  const labels: Label[] = [];
  // Letters and numbers along the frame, as the move log names points. On a phone the frame is too thin for them.
  if (!narrow && !(reach && reach.h < 500))
    for (let k = 0; k < b.shown; k++) {
      const [x, y] = [b.from.x + k, b.from.y + k];
      const colour = '#f0dfc0';
      labels.push({ id: `col:${x}`, x: b.centre(x, 0)[0], y: b.y - 13, text: coord(n, x, 0)[0], size: 14, colour }, { id: `row:${y}`, x: b.x - 13, y: b.centre(0, y)[1], text: String(n - y), size: 14, colour });
    }

  const figures: FigureSpot[] = [];
  const seats: Thing[] = v.seats.map((seat, i) => {
    const side = (i + 1) as Side;
    const you = f.seat === null ? side === 1 : side === mine;
    const { feet, ...plate } = b.plates[you ? 'you' : 'rival'];
    figures.push({ seat, ...feet, tone: side === 1 ? '#3b4048' : '#d9d2c2' });
    const name = formatSeat(f, seat);
    const taken = `Took ${v.taken[seat]}`;
    const line = v.scores ? `${points(v.scores[seat])} ${v.scores[seat] === 1 ? 'point' : 'points'}` : side === 2 ? `${taken} · Komi ${points(v.komi)}` : taken;
    const tx = plate.x + (narrow ? 50 : 72);
    const fit = plate.x + plate.w - tx - 8;
    const agreed = v.phase === 'count' && v.agreed.includes(seat);
    labels.push(
      { id: `name:${i}`, x: tx, y: plate.y + plate.h * 0.32, text: name, size: narrow ? 15 : 21, align: 'start', look: 'strong', fit },
      { id: `line:${i}`, x: tx, y: plate.y + plate.h * 0.7, text: agreed ? `${line} ✓` : line, short: agreed ? '✓' : taken, size: narrow ? 13 : 16, align: 'start', fit, look: v.scores ? 'strong' : undefined },
    );
    return { id: `seat:${i}`, kind: 'seat', ...plate, owner: side, active: f.activeSeats.includes(seat), label: `${SEAT_SHAPES[i]} ${name}: ${NAMES[side]}, ${v.taken[seat]} stones taken${side === 2 ? `, komi ${v.komi}` : ''}${v.scores ? `, ${v.scores[seat]} points` : ''}${agreed ? ', agreed' : ''}` };
  });

  const tags: Thing[] = [];
  const tag = (at: number, kind: string, text: string, about: string) => {
    const moveIndex = legal.get(kind);
    const box = b.tags[at];
    tags.push({ id: `tag:${kind}`, kind: 'tag', ...box, label: text, move: moveIndex === undefined ? { kind } : f.legalMoves[moveIndex], moveIndex, about, selected: p?.kind === kind, raise: 4, can: moveIndex !== undefined });
    labels.push({ id: `tag:${kind}`, x: box.x + box.w / 2, y: box.y + box.h / 2 - (p?.kind === kind ? 4 : 0), text, size: narrow ? 17 : 21, look: 'strong', colour: '#2a1c10' });
  };
  if (f.seat !== null && v.phase === 'play') tag(0, 'pass', 'Pass', 'When both players pass, the board is counted.');
  if (f.seat !== null && v.phase === 'count') {
    tag(0, 'agree', 'Agree', 'The game ends once both players agree.');
    tag(1, 'resume', 'Play on', 'The next two passes then end the game, and every stone counts as alive.');
  }
  if (close) tags.push({ id: 'map', kind: 'map', ...b.map, label: 'Show the whole board', select: 'whole', stones: Array.from(cells, (c) => CELLS[c]).join(''), n, part: close });

  const heap: Thing[] = f.seat !== null && v.phase === 'play' ? heapSpots(b).map((spot) => ({ ...spot, kind: 'stone', label: '', side2: mine, last: false, dead: false, owner: 0, stuff: 'stone', draggable: yours && spot.id === 'supply' })) : [];

  const chosen = p?.kind === 'place' ? coord(n, p.x!, p.y!) : '';
  return {
    width: b.width,
    height: b.height,
    status: status(f, v, close !== null),
    badge: v.phase === 'count' ? 'Counting' : undefined,
    confirmLabel: { place: `Place ${chosen}`, pass: 'Pass', agree: 'Agree', resume: 'Play on', mark: 'Mark' }[p?.kind ?? ''],
    items: [...spaces, ...seats, ...tags, ...stones, ...heap],
    labels,
    figures,
    gone,
    aim: !close,
    n,
    board: b,
    dots: stars(n),
  };
}

/** Stones and marks keep 3:1 against the board, or carry an outline that does. */
export const COLOURS = {
  table: { board: '#d9a95f', line: '#3a2712', stone: ['#1d2024', '#f4efe4'] },
  light: { board: '#ffffff', line: '#000000', stone: ['#000000', '#ffffff'] },
  dark: { board: '#000000', line: '#ffffff', stone: ['#000000', '#ffffff'] },
} as const;
