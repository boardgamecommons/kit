// How a game of Reversi was won. Discs change hands all game, so a big turn early on says little: what lasts is a disc nobody can turn
// over again. A move's worth is how many of those it made sure of, counted from the corners.
import { weightiest, type Frame, type GameStory, type SeatId } from '@boardgamecommons/core';
import { after, cellsOf, flips, N, type Cells, type Side } from '../src/board.ts';
import type { State } from '../src/index.ts';
import { coord } from './model.ts';

const AXES = [[1, 0], [0, 1], [1, 1], [1, -1]] as const;

/** The discs of `side` that can never be turned over: on every line through one, one end is the board's edge or another such disc of its own
 * colour, or the line is full. It can miss some, but never claims one that could turn. */
export function settled(cells: Cells, side: Side): Set<number> {
  const inside = (x: number, y: number) => x >= 0 && y >= 0 && x < N && y < N;
  const full = (x: number, y: number, dx: number, dy: number) => {
    for (const k of [1, -1]) for (let [a, b] = [x, y]; inside(a, b); a += dx * k, b += dy * k) if (!cells[b * N + a]) return false;
    return true;
  };
  const safe = new Set<number>();
  for (let grew = true; grew; ) {
    grew = false;
    for (let i = 0; i < cells.length; i++) {
      if (cells[i] !== side || safe.has(i)) continue;
      const [x, y] = [i % N, Math.floor(i / N)];
      const held = (dx: number, dy: number) => !inside(x + dx, y + dy) || safe.has((y + dy) * N + x + dx);
      if (AXES.every(([dx, dy]) => held(dx, dy) || held(-dx, -dy) || full(x, y, dx, dy))) {
        safe.add(i);
        grew = true;
      }
    }
  }
  return safe;
}

export async function story(frame: Frame): Promise<GameStory> {
  const v = frame.view as unknown as State;
  let cells: Cells = new Int8Array(N * N);
  [cells[27], cells[36], cells[28], cells[35]] = [2, 2, 1, 1];
  const held = [0, 0, 0];
  const moves = frame.log.flatMap((e) =>
    e.events.filter((ev) => ev.type === 'placed').map((ev) => {
      const seat = String(ev.seat) as SeatId;
      const side: Side = seat === v.seats[0] ? 1 : 2;
      const [x, y] = [Number(ev.x), Number(ev.y)];
      const turned = flips(cells, y * N + x, side);
      cells = after(cells, y * N + x, side, turned);
      const now = settled(cells, side).size;
      const weight = now - held[side];
      held[side] = now;
      const corner = x % (N - 1) === 0 && y % (N - 1) === 0;
      const text = `${corner ? `took the ${coord(x, y)} corner` : `played ${coord(x, y)}`}${weight > 1 ? `: ${weight} discs that can’t be turned back` : ` and turned ${turned.length}`}`;
      return { seq: e.seq, seat, weight, turned: turned.length, text };
    }),
  );
  const [black, white] = v.seats.map((_, i) => cellsOf(v.board, v.seats).filter((c) => c === i + 1).length);
  const best: GameStory['best'] = {};
  for (const seat of v.seats) {
    const own = moves.filter((m) => m.seat === seat);
    const [top] = weightiest(own.some((m) => m.weight > 0) ? own : own.map((m) => ({ ...m, weight: m.turned })), 1);
    if (top) best[seat] = { seq: top.seq, text: top.text[0].toUpperCase() + top.text.slice(1) };
  }
  return {
    how: black === white ? `${black} discs each` : `By ${Math.abs(black - white)}, ${Math.max(black, white)} discs to ${Math.min(black, white)}`,
    turns: weightiest(moves.filter((m) => m.weight > 0)).map((m) => ({ seq: m.seq, text: `{${m.seat}} ${m.text}` })),
    best,
  };
}
