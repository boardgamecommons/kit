// A fast board for the Go bots: it plays thousands of moves inside one bot turn. Chains are kept as linked rings with a count of the
// empty sides round them, and the sum and the sum of squares of those points, which together say when a chain is down to one liberty.
// A repeated position is only caught for a single-stone ko here; the rules (board.ts) are what decide the move the bot really makes.
import type { Rng } from '@boardgamecommons/core';
import type { Cells, Side } from './board.ts';

/** Local shapes worth answering with, by the eight points round a move: X and O are the two colours either way round, `x` is anything but X,
 * `o` anything but O, `?` anything, and `-` the edge. From the published MoGo playout rules (Gelly, Wang, Munos and Teytaud, 2006). */
const SHAPES = [
  'XOX' + '. .' + '???', // a hane that encloses
  'XO.' + '. .' + '?.?', // a hane
  'XO?' + 'X .' + 'x.?', // a turn
  '.O.' + 'X .' + '...', // a stone diagonally behind
  'XO?' + 'O o' + '?o?', // a cut
  'XO?' + 'O X' + '???', // a cut already peeped at
  '?X?' + 'O O' + 'ooo', // a cut between two stones
  'OX?' + 'o O' + '???', // a cut at a knight's move
  'X.?' + 'O ?' + '---', // along the edge
  'OX?' + 'X O' + '---',
  '?X?' + 'x O' + '---',
  '?XO' + 'x x' + '---',
  '?OX' + 'X O' + '---',
];
/** Each shape character as the point values it accepts: 0 empty, 1 X, 2 O, 3 off the board. */
const ACCEPTS: Record<string, number[]> = { '.': [0], X: [1], O: [2], x: [0, 2, 3], o: [0, 1, 3], '?': [0, 1, 2, 3], '-': [3] };

/** In a point's surroundings, two bits a point: the low bits of the four points beside it. All set in `round` means each is Black's or the edge;
 * the bits above them say the same for White. */
const BESIDE = 4096 + 256 + 64 + 4;
/** The low bits of the four corners. */
const CORNERS = 16384 + 1024 + 16 + 1;

let shapes: Uint8Array | null = null;
/** Every surrounding that matches a shape, turned, mirrored and with its colours swapped, looked up by its eight points as base 4. */
function shapeTable(): Uint8Array {
  if (shapes) return shapes;
  const table = new Uint8Array(65536);
  const fill = (cells: number[][], at: number, code: number) => {
    if (at === 8) table[code] = 1;
    else for (const v of cells[at]) fill(cells, at + 1, code * 4 + v);
  };
  for (const s of SHAPES)
    for (const swap of [false, true]) {
      let grid = Array.from(s, (c) => (c === ' ' ? [] : ACCEPTS[c].map((v) => (swap && (v === 1 || v === 2) ? 3 - v : v))));
      for (let turn = 0; turn < 8; turn++) {
        fill(grid.filter((_, i) => i !== 4), 0, 0);
        grid = turn === 3 ? [2, 1, 0, 5, 4, 3, 8, 7, 6].map((i) => grid[i]) : [6, 3, 0, 7, 4, 1, 8, 5, 2].map((i) => grid[i]);
      }
    }
  return (shapes = table);
}

/** Points are numbered with a border: point (x, y) is (y + 1) * (n + 1) + x + 1, and `side` 3 is off the board. */
export class Fast {
  readonly n: number;
  readonly w: number;
  readonly col: Int8Array;
  readonly head: Int16Array;
  readonly nxt: Int16Array;
  /** By chain head: empty sides, the sum of those points, and of their squares. */
  readonly libs: Int16Array;
  readonly sum: Int32Array;
  readonly sq: Int32Array;
  readonly size: Int16Array;
  /** The empty points in no order, and where each one is in that list. */
  readonly empty: Int16Array;
  readonly where: Int16Array;
  empties = 0;
  ko = 0;
  /** The eight points round each one, as base 4 in reading order: its place in the table of shapes. Kept up to date with every stone. */
  readonly round: Int32Array;
  /** The four points beside each one, from p * 4. */
  readonly near: Int16Array;
  private readonly shapes = shapeTable();
  private seed = 1;
  private readonly tried: Int16Array;

  constructor(cells: Cells, n: number, ko = -1) {
    this.n = n;
    const w = (this.w = n + 1);
    const len = w * (n + 2) + 1;
    this.col = new Int8Array(len).fill(3);
    this.head = new Int16Array(len);
    this.nxt = new Int16Array(len);
    this.libs = new Int16Array(len);
    this.size = new Int16Array(len);
    this.empty = new Int16Array(len);
    this.where = new Int16Array(len);
    this.tried = new Int16Array(8);
    this.sum = new Int32Array(len);
    this.sq = new Int32Array(len);
    this.near = new Int16Array(len * 4);
    this.round = new Int32Array(len);
    for (let i = 0; i < n * n; i++) {
      const p = this.point(i);
      this.near.set([p - 1, p + 1, p - w, p + w], p * 4);
      this.col[p] = 0;
      this.where[p] = this.empties;
      this.empty[this.empties++] = p;
    }
    for (let i = 0; i < n * n; i++) {
      const p = this.point(i);
      const { col, round } = this;
      round[p] = (((((((col[p - w - 1] * 4 + col[p - w]) * 4 + col[p - w + 1]) * 4 + col[p - 1]) * 4 + col[p + 1]) * 4 + col[p + w - 1]) * 4 + col[p + w]) * 4) + col[p + w + 1];
    }
    for (let i = 0; i < n * n; i++) if (cells[i]) this.play(this.point(i), cells[i] as Side);
    this.ko = ko < 0 ? 0 : this.point(ko);
  }

  point(i: number): number {
    return (((i / this.n) | 0) + 1) * this.w + (i % this.n) + 1;
  }
  index(p: number): number {
    return (((p / this.w) | 0) - 1) * this.n + (p % this.w) - 1;
  }

  reseed(rng: Rng): void {
    this.seed = rng.int(0x7ffffffe) + 1;
  }
  random(n: number): number {
    let s = this.seed;
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    this.seed = s;
    return (s >>> 0) % n;
  }

  copy(from: Fast): void {
    this.col.set(from.col);
    this.head.set(from.head);
    this.nxt.set(from.nxt);
    this.libs.set(from.libs);
    this.size.set(from.size);
    this.empty.set(from.empty);
    this.where.set(from.where);
    this.sum.set(from.sum);
    this.sq.set(from.sq);
    this.round.set(from.round);
    this.empties = from.empties;
    this.ko = from.ko;
  }

  /** Whether the chain with this head has one liberty left. */
  atari(h: number): boolean {
    return this.libs[h] * this.sq[h] === this.sum[h] * this.sum[h];
  }

  legal(p: number, side: number): boolean {
    const { col, head, w } = this;
    if (col[p] !== 0 || p === this.ko) return false;
    let q = p - 1;
    if (col[q] === 0 || (col[q] !== 3 && (col[q] === side) !== this.atari(head[q]))) return true;
    q = p + 1;
    if (col[q] === 0 || (col[q] !== 3 && (col[q] === side) !== this.atari(head[q]))) return true;
    q = p - w;
    if (col[q] === 0 || (col[q] !== 3 && (col[q] === side) !== this.atari(head[q]))) return true;
    q = p + w;
    return col[q] === 0 || (col[q] !== 3 && (col[q] === side) !== this.atari(head[q]));
  }

  /** Filling this point would fill the mover's own eye. */
  eye(p: number, side: number): boolean {
    const c = this.round[p];
    const mine = BESIDE * side;
    if ((c & mine) !== mine) return false;
    const [black, white] = [c & CORNERS, (c >> 1) & CORNERS];
    let bad = side === 1 ? white & ~black : black & ~white;
    if (!bad) return true;
    bad &= bad - 1;
    // One hostile corner is no harm in the middle of the board, and spoils an eye at the edge.
    return !bad && (black & white) === 0;
  }

  /** Whether a stone here leaves its chain with one liberty. Taking something is never counted as that. */
  selfAtari(p: number, side: number): boolean {
    const { col, head, near, libs, sum, sq } = this;
    let left = 0;
    let total = 0;
    let squares = 0;
    let [h1, h2, h3] = [0, 0, 0];
    for (let k = p * 4, end = k + 4; k < end; k++) {
      const q = near[k];
      const c = col[q];
      if (c === 0) {
        left++;
        total += q;
        squares += q * q;
      } else if (c !== 3) {
        const h = head[q];
        if (c !== side) {
          if (libs[h] * sq[h] === sum[h] * sum[h]) return false;
          continue;
        }
        // The chain brings its liberties, all but this point.
        left--;
        total -= p;
        squares -= p * p;
        if (h === h1 || h === h2 || h === h3) continue;
        h3 = h2;
        h2 = h1;
        h1 = h;
        left += libs[h];
        total += sum[h];
        squares += sq[h];
      }
    }
    return left * squares === total * total;
  }

  shaped(p: number): boolean {
    return this.shapes[this.round[p]] === 1;
  }

  /** Tells the eight points round `p` that `by` was added to it. */
  private stamp(p: number, by: number): void {
    const { round, w } = this;
    round[p + w + 1] += by * 16384;
    round[p + w] += by * 4096;
    round[p + w - 1] += by * 1024;
    round[p + 1] += by * 256;
    round[p - 1] += by * 64;
    round[p - w + 1] += by * 16;
    round[p - w] += by * 4;
    round[p - w - 1] += by;
  }

  /** Takes a chain off the board. */
  private lift(h: number): number {
    const { col, nxt, near, head, libs, sum, sq, empty, where } = this;
    let s = h;
    let count = 0;
    let left = this.empties;
    do {
      this.stamp(s, -col[s]);
      col[s] = 0;
      where[s] = left;
      empty[left++] = s;
      count++;
      s = nxt[s];
    } while (s !== h);
    this.empties = left;
    do {
      const square = s * s;
      for (let k = s * 4, end = k + 4; k < end; k++) {
        const q = near[k];
        const c = col[q];
        if (c === 0 || c === 3) continue;
        const o = head[q];
        libs[o]++;
        sum[o] += s;
        sq[o] += square;
      }
      s = nxt[s];
    } while (s !== h);
    return count;
  }

  /** Plays a legal move. Returns how many stones it took. */
  play(p: number, side: number): number {
    const { col, head, near, nxt, libs, sum, sq, size, empty, where } = this;
    const last = empty[--this.empties];
    const at = where[p];
    empty[at] = last;
    where[last] = at;
    const square = p * p;
    const from = p * 4;
    const to = from + 4;
    let free = 0;
    let total = 0;
    let squares = 0;
    let own = 0;
    let foe = 0;
    for (let k = from; k < to; k++) {
      const q = near[k];
      const c = col[q];
      if (c === 0) {
        free++;
        total += q;
        squares += q * q;
      } else if (c !== 3) {
        const h = head[q];
        libs[h]--;
        sum[h] -= p;
        sq[h] -= square;
        if (c === side) own++;
        else foe++;
      }
    }
    col[p] = side;
    head[p] = p;
    nxt[p] = p;
    size[p] = 1;
    libs[p] = free;
    sum[p] = total;
    sq[p] = squares;
    this.ko = 0;
    this.stamp(p, side);
    if (own)
      for (let k = from; k < to; k++) {
        const q = near[k];
        if (col[q] !== side) continue;
        let a = head[p];
        let b = head[q];
        if (a === b) continue;
        if (size[a] < size[b]) {
          const t = a;
          a = b;
          b = t;
        }
        let s = b;
        do {
          head[s] = a;
          s = nxt[s];
        } while (s !== b);
        const t = nxt[a];
        nxt[a] = nxt[b];
        nxt[b] = t;
        size[a] += size[b];
        libs[a] += libs[b];
        sum[a] += sum[b];
        sq[a] += sq[b];
      }
    if (!foe) return 0;
    let taken = 0;
    let only = 0;
    for (let k = from; k < to; k++) {
      const q = near[k];
      if (col[q] === 3 - side && libs[head[q]] === 0) {
        taken += this.lift(head[q]);
        only = q;
      }
    }
    // A lone stone that took a lone stone, and could be taken straight back.
    if (taken === 1 && !own && libs[p] === 1) this.ko = only;
    return taken;
  }

  /** The answer nearest the last move: take what it left in danger, save a chain it put in danger, or make a known shape. 0 for none. */
  private answer(last: number, side: number): number {
    const { col, head, near, tried, w, libs, sum, sq, shapes, round } = this;
    const mine = head[last];
    if (libs[mine] * sq[mine] === sum[mine] * sum[mine]) {
      const take = sum[mine] / libs[mine];
      if (take !== this.ko) return take;
    }
    for (let k = last * 4, end = k + 4; k < end; k++) {
      const q = near[k];
      if (col[q] !== side) continue;
      const h = head[q];
      if (libs[h] * sq[h] !== sum[h] * sum[h]) continue;
      const save = sum[h] / libs[h];
      if (this.legal(save, side) && !this.selfAtari(save, side)) return save;
    }
    let found = 0;
    for (let row = last - w - 1, end = last + w; row < end; row += w)
      for (let p = row; p < row + 3; p++)
        if (col[p] === 0 && shapes[round[p]]) tried[found++] = p;
    while (found) {
      const at = this.random(found);
      const p = tried[at];
      if (this.legal(p, side) && !this.selfAtari(p, side)) return p;
      tried[at] = tried[--found];
    }
    return 0;
  }

  /** Plays on to the end from `side`, and returns how far Black is ahead on the board. `first` hears who played each point first, and `own`
   * adds up whose each point was: +1 for Black, -1 for White. */
  finish(side: number, last: number, first: Int8Array, own: Int32Array): number {
    const { empty, col, round, n, w } = this;
    let quiet = 0;
    for (let left = n * n * 3; left > 0 && quiet < 2; left--) {
      let p = last ? this.answer(last, side) : 0;
      if (!p) {
        const count = this.empties;
        const mine = BESIDE * side;
        let at = count ? this.random(count) : 0;
        for (let k = 0; k < count; k++) {
          const q = empty[at];
          if (++at === count) at = 0;
          if (q === this.ko) continue;
          const c = round[q];
          const free = BESIDE & ~(c | (c >> 1));
          // Beside two empty points a stone is always legal and never in danger.
          if (!(free & (free - 1))) {
            if (!free && (((c & mine) === mine && this.eye(q, side)) || !this.legal(q, side))) continue;
            if (k < 8 && this.selfAtari(q, side)) continue;
          }
          p = q;
          break;
        }
      }
      if (p) {
        this.play(p, side);
        if (!first[p]) first[p] = side;
        quiet = 0;
      } else {
        quiet++;
        this.ko = 0;
      }
      last = p;
      side = 3 - side;
    }
    let ahead = 0;
    for (let y = 1; y <= n; y++)
      for (let p = y * w + 1, end = p + n; p < end; p++) {
        const o = col[p] || this.owner(p);
        if (o === 1) ahead++, own[p]++;
        else if (o === 2) ahead--, own[p]--;
      }
    return ahead;
  }

  /** Whose a point is once a playout is over: its stone's, or the one colour round it. */
  owner(p: number): number {
    const { col, w } = this;
    if (col[p]) return col[p];
    const all = (col[p - 1] === 3 ? 0 : col[p - 1]) | (col[p + 1] === 3 ? 0 : col[p + 1]) | (col[p - w] === 3 ? 0 : col[p - w]) | (col[p + w] === 3 ? 0 : col[p + w]);
    return all === 3 ? 0 : all;
  }
}
