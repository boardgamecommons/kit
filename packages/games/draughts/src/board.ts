// The two draughts boards as numbers, for the rules, the bots and the table. Only the dark squares count: they are numbered from 1 at the
// top left as players write them down, and held here from 0. Black starts at the top and moves down.

/** Each dark square: 0 is empty, 1 a black man, 2 a white man, 3 a black king, 4 a white king. */
export type Cells = Int8Array;
export type Side = 1 | 2;
export type Rules = 'english' | 'international';

export interface Board {
  /** Squares along one side. */
  n: number;
  /** Rows of men each player starts with. */
  rows: number;
  first: Side;
  /** Kings go any distance along a diagonal. */
  flying: boolean;
  /** Men may jump backwards. */
  back: boolean;
  /** Of all the ways to take, only those that take the most are allowed. */
  most: boolean;
  /** For each square, the next one up left, up right, down right and down left, or -1. */
  next: Int16Array;
}

const board = (o: Omit<Board, 'next'>): Board => {
  const { n } = o;
  const next = new Int16Array(n * n * 2).fill(-1);
  for (let i = 0; i < (n * n) / 2; i++) {
    const [x, y] = xy(n, i);
    [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([dx, dy], d) => {
      if (x + dx >= 0 && x + dx < n && y + dy >= 0 && y + dy < n) next[i * 4 + d] = at(n, x + dx, y + dy);
    });
  }
  return { ...o, next };
};
/** The column and row of a dark square, counted from the top left. */
export const xy = (n: number, i: number): [number, number] => {
  const y = Math.floor((i * 2) / n);
  return [(i * 2) % n + (y % 2 ? 0 : 1), y];
};
/** The dark square in a column and row. */
export const at = (n: number, x: number, y: number): number => (y * n + x) >> 1;

export const BOARDS: Record<Rules, Board> = {
  english: board({ n: 8, rows: 3, first: 1, flying: false, back: false, most: false }),
  international: board({ n: 10, rows: 4, first: 2, flying: true, back: true, most: true }),
};

/** A whole move: every square the man stands on, and the men it takes. */
export interface Play { path: number[]; takes: number[] }

export const opening = ({ n, rows }: Board): Cells => Int8Array.from({ length: (n * n) / 2 }, (_, i) => (i < (rows * n) / 2 ? 1 : i >= ((n - rows) * n) / 2 ? 2 : 0));
export const sideOf = (man: number): Side => (man & 1 ? 1 : 2);
const forward = (side: Side) => (side === 1 ? 2 : 0);
/** The row a man of `side` is crowned on. */
export const farRow = ({ n }: Board, side: Side, i: number) => (side === 1 ? i >= (n * (n - 1)) / 2 : i < n / 2);

/** One man that can be jumped in one direction. Nothing leaves the board until the move is over, so where that lands, and what there is to
 * jump from there, stay the same however the mover came to it. */
interface Jump {
  over: number;
  /** The first square past it, and the direction. */
  way: number;
  /** One bit for each man that can be taken. There are never more than 20 on a side. */
  bit: number;
  /** Every square it may land on, nearest first. */
  lands: number[];
  /** The jumps that may follow, in order, and the square each is made from. */
  then: Jump[] | null;
  at: number[];
}

/** Every jump one man can make, each to its very end, or as far as it takes the most. Ways round that take the same men and end on the same
 * square are one move, and the first found stands for them all. */
function jumpsOf(b: Board, cells: Cells, from: number, out: Play[], most: number): number {
  const { next, flying } = b;
  const man = cells[from];
  const side = sideOf(man);
  const fly = man > 2 && flying;
  const all = man > 2 || b.back;
  const start = all ? 0 : forward(side);
  const end = all ? 4 : start + 2;
  const made: Record<number, Jump> = {};
  const bits: Record<number, number> = {};
  let bit = 1;
  const find = (i: number, d: number): Jump | undefined => {
    let over = next[i * 4 + d];
    if (fly) while (over >= 0 && !cells[over]) over = next[over * 4 + d];
    if (over < 0 || !cells[over] || sideOf(cells[over]) === side) return undefined;
    let to = next[over * 4 + d];
    if (to < 0 || cells[to]) return undefined;
    const way = to * 4 + d;
    if (made[way]) return made[way];
    if (!bits[over]) (bits[over] = bit), (bit <<= 1);
    const lands = [to];
    if (fly) while ((to = next[to * 4 + d]) >= 0 && !cells[to]) lands.push(to);
    return (made[way] = { over, way, bit: bits[over], lands, then: null, at: [] });
  };
  const follow = (jump: Jump): Jump[] => {
    const then: Jump[] = [];
    const ahead = jump.way & 3;
    for (const to of jump.lands)
      for (let d = start; d < end; d++) {
        // Straight back is only what it has just jumped, and the nearest square has already gone on straight ahead.
        if (d === (ahead ^ 2) || (d === ahead && to !== jump.lands[0])) continue;
        const more = find(to, d);
        if (more) then.push(more), jump.at.push(to);
      }
    return (jump.then = then);
  };

  const path = [from];
  const takes: number[] = [];
  // What follows a jump depends only on it and on the men gone by then, so making it again with the same men gone finds nothing new.
  let been: Set<number> | undefined;
  let ends: Set<number> | undefined;
  /** Goes on from a jump that brought it to `got` men taken, `gone`. */
  const go = (jump: Jump, gone: number, got: number) => {
    const then = jump.then ?? follow(jump);
    let more = false;
    for (let k = 0; k < then.length; k++) {
      const on = then[k];
      if (gone & on.bit) continue;
      more = true;
      const key = (gone | on.bit) * 256 + on.way;
      been ??= new Set();
      if (been.has(key)) continue;
      been.add(key);
      path[got] = jump.at[k];
      takes[got] = on.over;
      go(on, gone | on.bit, got + 1);
    }
    if (more || (b.most && got < most)) return;
    if (b.most && got > most) (most = got), (out.length = 0);
    for (const to of jump.lands) {
      if (got > 1) {
        const key = gone * 256 + to;
        ends ??= new Set();
        if (ends.has(key)) continue;
        ends.add(key);
      }
      out.push({ path: [...path.slice(0, got), to], takes: takes.slice(0, got) });
    }
  };
  cells[from] = 0;
  for (let d = start; d < end; d++) {
    const jump = find(from, d);
    if (jump) (takes[0] = jump.over), go(jump, jump.bit, 1);
  }
  cells[from] = man;
  return most;
}

/** The jumps open to `side`, or to the one man at `only`, which then need not be the most on the board. */
export function jumps(b: Board, cells: Cells, side: Side, only?: number): Play[] {
  const out: Play[] = [];
  let most = 1;
  for (let i = 0; i < cells.length; i++) if (cells[i] && sideOf(cells[i]) === side && (only === undefined || only === i)) most = jumpsOf(b, cells, i, out, most);
  return out;
}

/** True when `side` has something to take, and so has to. */
export function mustTake(b: Board, cells: Cells, side: Side): boolean {
  const { next } = b;
  for (let i = 0; i < cells.length; i++) {
    const man = cells[i];
    if (!man || sideOf(man) !== side) continue;
    const all = man > 2 || b.back;
    const start = all ? 0 : forward(side);
    for (let d = start; d < (all ? 4 : start + 2); d++) {
      let over = next[i * 4 + d];
      if (man > 2 && b.flying) while (over >= 0 && !cells[over]) over = next[over * 4 + d];
      if (over < 0 || !cells[over] || sideOf(cells[over]) === side) continue;
      const to = next[over * 4 + d];
      if (to >= 0 && !cells[to]) return true;
    }
  }
  return false;
}

/** Where the man at `i` may go when there is nothing to take. */
export function walks(b: Board, cells: Cells, i: number, out: Play[] = []): Play[] {
  const man = cells[i];
  const start = man > 2 ? 0 : forward(sideOf(man));
  for (let d = start; d < (man > 2 ? 4 : start + 2); d++)
    for (let to = b.next[i * 4 + d]; to >= 0 && !cells[to]; to = b.next[to * 4 + d]) {
      out.push({ path: [i, to], takes: [] });
      if (man < 3 || !b.flying) break;
    }
  return out;
}

/** Every legal move of `side`, in board order. */
export function plays(b: Board, cells: Cells, side: Side): Play[] {
  if (mustTake(b, cells, side)) return jumps(b, cells, side);
  const out: Play[] = [];
  for (let i = 0; i < cells.length; i++) if (cells[i] && sideOf(cells[i]) === side) walks(b, cells, i, out);
  return out;
}

/** True when this move crowns the man that makes it. A man only passing the far row in the middle of a jump is not crowned. */
export const crowns = (b: Board, cells: Cells, { path }: Play): boolean => cells[path[0]] < 3 && farRow(b, sideOf(cells[path[0]]), path[path.length - 1]);

export function after(b: Board, cells: Cells, play: Play): Cells {
  const next = cells.slice();
  const man = cells[play.path[0]];
  next[play.path[0]] = 0;
  for (const i of play.takes) next[i] = 0;
  next[play.path[play.path.length - 1]] = crowns(b, cells, play) ? man + 2 : man;
  return next;
}

/** Turns, both players' counted, that only kings may move for with nothing taken. */
export const QUIET: Record<Rules, number> = { english: 80, international: 50 };

const CODE: Record<string, number> = { b: 1, w: 2, B: 3, W: 4 };
/** The board of the game's state as numbers. */
export const cellsOf = (board: (string | null)[]): Cells => Int8Array.from(board, (man) => (man ? CODE[man[0]] : 0));
