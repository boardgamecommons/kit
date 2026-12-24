// The Go board as numbers: chains, captures, repeats and area. Pure, and fast enough that every legal move on a 19×19 board fits the
// sandbox's 25 ms. The rules (index.ts), the bots (bot.ts) and the table (ui/) all read positions through it.

/** 0 is empty, 1 a black stone, 2 a white one. Row-major: index y * n + x. */
export type Cells = Int8Array;
export type Side = 1 | 2;

const tables = new Map<number, Int32Array>();
/** For each point and colour, 53 random bits in two halves. The same on every device, because saved games hold keys made from them. */
function bits(n: number): Int32Array {
  let t = tables.get(n);
  if (t) return t;
  t = new Int32Array(n * n * 4);
  let s = 0x9e3779b9;
  const next = () => {
    s = (s + 0x6d2b79f5) | 0;
    let x = Math.imul(s ^ (s >>> 15), 1 | s);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return x ^ (x >>> 14);
  };
  for (let i = 0; i < t.length; i += 2) [t[i], t[i + 1]] = [next(), next() & 0x1fffff];
  tables.set(n, t);
  return t;
}
const join = (lo: number, hi: number) => hi * 4294967296 + (lo >>> 0);

export type Position = {
  n: number;
  cells: Cells;
  /** The chain each point belongs to, or -1. */
  chain: Int16Array;
  /** Each chain's stones, liberties and share of the key. */
  chains: { side: Side; stones: number[]; liberties: number; lo: number; hi: number }[];
  lo: number;
  hi: number;
};

const around = new Map<number, Int16Array>();
/** The four neighbours of point i, at i * 4 onwards; -1 is off the board. */
export function neighbours(n: number): Int16Array {
  let t = around.get(n);
  if (t) return t;
  t = new Int16Array(n * n * 4).fill(-1);
  for (let i = 0; i < n * n; i++) {
    if (i % n) t[i * 4] = i - 1;
    if (i % n < n - 1) t[i * 4 + 1] = i + 1;
    if (i >= n) t[i * 4 + 2] = i - n;
    if (i < n * n - n) t[i * 4 + 3] = i + n;
  }
  around.set(n, t);
  return t;
}

export function read(cells: Cells, n: number): Position {
  const next = neighbours(n);
  const z = bits(n);
  const chain = new Int16Array(n * n).fill(-1);
  const counted = new Int16Array(n * n).fill(-1);
  const chains: Position['chains'] = [];
  let [lo, hi] = [0, 0];
  for (let start = 0; start < cells.length; start++) {
    if (!cells[start] || chain[start] >= 0) continue;
    const side = cells[start] as Side;
    const c = { side, stones: [start], liberties: 0, lo: 0, hi: 0 };
    const id = chains.push(c) - 1;
    chain[start] = id;
    for (let k = 0; k < c.stones.length; k++) {
      const i = c.stones[k];
      const at = i * 4 + side * 2 - 2;
      c.lo ^= z[at];
      c.hi ^= z[at + 1];
      for (let d = i * 4; d < i * 4 + 4; d++) {
        const j = next[d];
        if (j < 0) continue;
        if (!cells[j]) {
          if (counted[j] !== id) (counted[j] = id), c.liberties++;
        } else if (cells[j] === side && chain[j] < 0) (chain[j] = id), c.stones.push(j);
      }
    }
    lo ^= c.lo;
    hi ^= c.hi;
  }
  return { n, cells, chain, chains, lo, hi };
}

/** What names a position. Two positions with the same stones share it, whoever moves next. */
export const keyOf = (p: Position): number => join(p.lo, p.hi);

export type Try = { ok: true; taken: number[]; key: number } | { ok: false; why: 'taken' | 'suicide' | 'repeat' };

/** What a stone of `side` at `i` would do. `seen` holds the key of every position the game has had. */
export function attempt(p: Position, i: number, side: Side, seen: ReadonlySet<number>): Try {
  if (p.cells[i]) return { ok: false, why: 'taken' };
  const next = neighbours(p.n);
  const z = bits(p.n);
  let lo = p.lo ^ z[i * 4 + side * 2 - 2];
  let hi = p.hi ^ z[i * 4 + side * 2 - 1];
  let free = false;
  const taken: number[] = [];
  for (let d = i * 4; d < i * 4 + 4; d++) {
    const j = next[d];
    if (j < 0) continue;
    const id = p.chain[j];
    if (id < 0) free = true;
    else if (p.chains[id].side === side) free ||= p.chains[id].liberties > 1;
    else if (p.chains[id].liberties === 1 && !taken.includes(id)) {
      taken.push(id);
      lo ^= p.chains[id].lo;
      hi ^= p.chains[id].hi;
    }
  }
  if (!free && !taken.length) return { ok: false, why: 'suicide' };
  const key = join(lo, hi);
  return seen.has(key) ? { ok: false, why: 'repeat' } : { ok: true, taken, key };
}

/** Every point `side` may play, in board order. */
export function openPoints(p: Position, side: Side, seen: ReadonlySet<number>): number[] {
  const out: number[] = [];
  for (let i = 0; i < p.cells.length; i++) if (!p.cells[i] && attempt(p, i, side, seen).ok) out.push(i);
  return out;
}

/** Whose each point is by area: a stone's own, an empty point's if only one colour reaches it, else 0. Dead stones are lifted off first. */
export function area(cells: Cells, n: number, dead: readonly number[] = []): Cells {
  const owner = cells.slice();
  for (const i of dead) owner[i] = 0;
  const next = neighbours(n);
  const seen = new Uint8Array(owner.length);
  for (let start = 0; start < owner.length; start++) {
    if (owner[start] || seen[start]) continue;
    const region = [start];
    seen[start] = 1;
    let reached = 0;
    for (let k = 0; k < region.length; k++)
      for (let d = region[k] * 4; d < region[k] * 4 + 4; d++) {
        const j = next[d];
        if (j < 0 || seen[j]) continue;
        if (owner[j]) reached |= owner[j];
        else (seen[j] = 1), region.push(j);
      }
    // Marked at the end, or the next region would read these points as stones.
    if (reached === 1 || reached === 2) for (const i of region) seen[i] = 1 + reached;
  }
  for (let i = 0; i < owner.length; i++) if (seen[i] > 1) owner[i] = seen[i] - 1;
  return owner;
}

const LINE = (n: number) => (n < 13 ? 2 : 3);
/** The star points, in the order a handicap fills them on this board. */
export function handicapPoints(n: number, stones: number): number[] {
  const [a, b, m] = [LINE(n), n - 1 - LINE(n), (n - 1) / 2];
  const at = (x: number, y: number) => y * n + x;
  const corners = [at(b, a), at(a, b), at(b, b), at(a, a)];
  if (stones < 2) return [];
  if (stones <= 4) return corners.slice(0, stones);
  const sides = [at(a, m), at(b, m), at(m, a), at(m, b)].slice(0, stones < 6 ? 0 : stones < 8 ? 2 : 4);
  return [...corners, ...sides, ...(stones % 2 ? [at(m, m)] : [])];
}
/** Where a board of this size prints its dots. */
export const stars = (n: number): number[] => (n === 9 ? handicapPoints(9, 5) : n === 13 ? handicapPoints(13, 5) : handicapPoints(n, 9));

/** A point's name as Go players write it: letters without I, and rows counted from the bottom. */
export const coord = (n: number, x: number, y: number): string => `${'ABCDEFGHJKLMNOPQRST'[x]}${n - y}`;

/** The board of the game's state as numbers. `seats` is Black, then White. */
export const cellsOf = (board: { cells: unknown[] }, seats: string[]): Cells => Int8Array.from(board.cells, (c) => (c === null ? 0 : c === seats[0] ? 1 : 2));
