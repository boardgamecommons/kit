// The Reversi board as numbers, for the rules, the bots and the table.

/** 0 is empty, 1 a black disc, 2 a white one. Row-major: index y * 8 + x. */
export type Cells = Int8Array;
export type Side = 1 | 2;
export const N = 8;

const STEPS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]] as const;
/** For each square and direction, the squares on the way to the edge. */
const RAYS: number[][][] = Array.from({ length: N * N }, (_, i) =>
  STEPS.map(([dx, dy]) => {
    const out: number[] = [];
    for (let [x, y] = [(i % N) + dx, Math.floor(i / N) + dy]; x >= 0 && y >= 0 && x < N && y < N; x += dx, y += dy) out.push(y * N + x);
    return out;
  }).filter((ray) => ray.length > 1),
);

/** The discs a disc of `side` at `i` would turn over. None means it can't be played there. */
export function flips(cells: Cells, i: number, side: Side): number[] {
  const out: number[] = [];
  if (cells[i]) return out;
  for (const ray of RAYS[i]) {
    if (cells[ray[0]] !== 3 - side) continue;
    let k = 1;
    while (k < ray.length && cells[ray[k]] === 3 - side) k++;
    if (k < ray.length && cells[ray[k]] === side) for (let j = 0; j < k; j++) out.push(ray[j]);
  }
  return out;
}

/** Every square `side` may play, in board order. */
export function openSquares(cells: Cells, side: Side): number[] {
  const out: number[] = [];
  for (let i = 0; i < cells.length; i++) if (!cells[i] && flips(cells, i, side).length) out.push(i);
  return out;
}

/** The position once `side` plays at `i` and turns over `turned`. */
export function after(cells: Cells, i: number, side: Side, turned: readonly number[]): Cells {
  const next = cells.slice();
  next[i] = side;
  for (const j of turned) next[j] = side;
  return next;
}

/** The board of the game's state as numbers. `seats` is Black, then White. */
export const cellsOf = (board: { cells: unknown[] }, seats: string[]): Cells => Int8Array.from(board.cells, (c) => (c === null ? 0 : c === seats[0] ? 1 : 2));
