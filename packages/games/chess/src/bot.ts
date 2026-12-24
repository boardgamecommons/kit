// The Chess bots read ahead: every reply to every move, one move deeper at a time, and past that only what is taken, until the board is quiet.
// They stop at a number of positions and never look at a clock, so a replay plays the same moves on any machine.
import type { BotDifficulty, Rng } from '@boardgamecommons/core';
import { becomes, from, KING, PAWN, ROOK, BISHOP, to, type Board, type Ply } from './board.ts';

/** Positions looked at for one move, and moves ahead at most. Hard's number holds the busiest positions inside the hosted engine's second. */
export const LEVELS = { easy: { budget: 600, ahead: 1 }, normal: { budget: 1200, ahead: 3 }, hard: { budget: 6000, ahead: 30 } } as const;
/** Easy sometimes plays any move at all, and misjudges the rest by up to this much, in hundredths of a pawn. */
const SLIP = 0.12;
const BLUR = 90;

const MATE = 30000;
const WON = MATE - 1000;
const INFINITE = 32000;
/** What a man is worth when it is taken, for looking at the best captures first. */
const PRICE = [0, 100, 320, 340, 500, 950, 2000];

/** How good the position is for the player to move. */
export function weigh(b: Board): number {
  let { early, late } = b;
  for (const side of [0, 1] as const) {
    const sign = side ? -1 : 1;
    const men = b.men[side];
    // Pawns on each file, and the one furthest back and furthest on, counted in ranks from their own side.
    files.fill(0, side * 8, side * 8 + 8);
    let bishops = 0;
    for (let k = 0; k < b.count[side]; k++) {
      const kind = b.at[men[k]] & 7;
      if (kind === PAWN) {
        const f = side * 8 + (men[k] & 7);
        const up = side ? men[k] >> 4 : 7 - (men[k] >> 4);
        if (!files[f]++ || up < rear[f]) rear[f] = up;
      } else if (kind === BISHOP) bishops++;
    }
    if (bishops > 1) (early += sign * 25), (late += sign * 45);
  }
  for (const side of [0, 1] as const) {
    const sign = side ? -1 : 1;
    const men = b.men[side];
    const [own, foe] = [side * 8, 8 - side * 8];
    for (let k = 0; k < b.count[side]; k++) {
      const sq = men[k];
      const kind = b.at[sq] & 7;
      const x = sq & 7;
      if (kind === PAWN) {
        const up = side ? sq >> 4 : 7 - (sq >> 4);
        // Doubled, alone, or past every pawn that could stop it.
        if (files[own + x] > 1 && up > rear[own + x]) (early -= sign * 10), (late -= sign * 18);
        if (!(x && files[own + x - 1]) && !(x < 7 && files[own + x + 1])) (early -= sign * 12), (late -= sign * 12);
        const clear = (f: number) => f < 0 || f > 7 || !files[foe + f] || 7 - rear[foe + f] <= up;
        if (clear(x) && clear(x - 1) && clear(x + 1)) (early += sign * PAST[up]), (late += sign * 2 * PAST[up]);
      } else if (kind === ROOK) {
        if (!files[own + x]) early += sign * (files[foe + x] ? 12 : 26);
      } else if (kind === KING) {
        // A king at home wants pawns in front of him.
        const up = side ? sq >> 4 : 7 - (sq >> 4);
        if (up < 2) for (let f = Math.max(0, x - 1); f <= Math.min(7, x + 1); f++) if (!files[own + f] || rear[own + f] > 2) early -= sign * 16;
      }
    }
  }
  const fight = Math.min(24, b.fight);
  const worth = ((early * fight + late * (24 - fight)) / 24) | 0;
  return (b.side ? -worth : worth) + 10;
}
const files = new Uint8Array(16);
const rear = new Uint8Array(16);
const PAST = [0, 4, 6, 12, 24, 42, 70, 0];

/** The sides of a stored result: exact, at least, at most. */
const [EXACT, LEAST, MOST] = [1, 2, 3];
const SLOTS = 1 << 13;

export class Thinker {
  private left = 0;
  private spent = false;
  private readonly b: Board;
  /** Positions already looked at, by their number. */
  private readonly keys = new Int32Array(SLOTS);
  private readonly best = new Int32Array(SLOTS);
  private readonly value = new Int16Array(SLOTS);
  private readonly how = new Uint8Array(SLOTS);
  /** Quiet moves that were too good for the other player to allow, by how far ahead, and by where they go. */
  private readonly killers = new Int32Array(128);
  private readonly history = new Int32Array(16 * 128);
  /** Every position on the way here, to see one come up again. */
  private readonly path: number[];

  constructor(b: Board, positions: readonly number[]) {
    this.b = b;
    this.path = [...positions];
  }

  /** Sorts moves by how much they promise: the best one known, then the most taken with the least, then what worked elsewhere. */
  private order(moves: Ply[], first: Ply, ply: number): Ply[] {
    const { at } = this.b;
    const n = moves.length;
    const marks: number[] = new Array(n);
    for (let i = 0; i < n; i++) {
      const m = moves[i];
      const taken = at[(m >> 7) & 127] & 7;
      const man = at[m & 127];
      marks[i] =
        m === first ? 1e9
        : taken ? 1e8 + PRICE[taken] * 16 - PRICE[man & 7]
        : (m >> 14) & 7 ? 9e7 + PRICE[(m >> 14) & 7]
        : m === this.killers[ply * 2] ? 8e7
        : m === this.killers[ply * 2 + 1] ? 7e7
        : this.history[man * 128 + ((m >> 7) & 127)];
    }
    // By insertion: the lists are short, and mostly in order already.
    for (let i = 1; i < n; i++) {
      const [m, mark] = [moves[i], marks[i]];
      let j = i - 1;
      for (; j >= 0 && marks[j] < mark; j--) (moves[j + 1] = moves[j]), (marks[j + 1] = marks[j]);
      (moves[j + 1] = m), (marks[j + 1] = mark);
    }
    return moves;
  }

  /** Plays out what can be taken, then weighs. Nobody has to go on taking. */
  private settle(low: number, high: number, ply: number): number {
    const { b } = this;
    if (this.left-- <= 0) return (this.spent = true), 0;
    const check = b.check();
    const now = check ? ply - MATE : weigh(b);
    if (!check) {
      if (now >= high) return now;
      if (now > low) low = now;
    }
    let top = now;
    for (const m of this.order(b.moves(!check), 0, ply)) {
      // Not worth looking at: even this much more would leave it behind.
      if (!check && !becomes(m) && now + PRICE[b.at[to(m)] & 7 || PAWN] + 150 < low) continue;
      if (!b.play(m)) continue;
      const value = -this.settle(-high, -low, ply + 1);
      b.back();
      if (this.spent) return 0;
      if (value > top) top = value;
      if (value > low) low = value;
      if (low >= high) break;
    }
    return top;
  }

  private look(deep: number, low: number, high: number, ply: number, mayPass: boolean): number {
    const { b, path } = this;
    if (b.quiet >= 100 || b.dead()) return 0;
    const { key } = b;
    for (let i = path.length - 2, n = Math.min(b.quiet, path.length); n > 1 && i >= 0; i -= 2, n -= 2) if (path[i] === key) return 0;
    const check = b.check();
    if (check) deep++;
    if (deep <= 0 || ply > 60) return this.settle(low, high, ply);
    if (this.left-- <= 0) return (this.spent = true), 0;

    const slot = b.key1 & (SLOTS - 1);
    const mark = (b.key2 ^ (b.side ? 0x5bd1e995 : 0) ^ (b.castling << 20) ^ (b.passed + 1)) | 1;
    const known = this.keys[slot] === mark;
    const first = known ? this.best[slot] : 0;
    if (known && this.how[slot] >> 2 >= deep) {
      const v = this.value[slot];
      const how = this.how[slot] & 3;
      // Wins and losses are kept as moves from the start, so they are only a guide to order.
      if (Math.abs(v) < WON && (how === EXACT || (how === LEAST ? v >= high : v <= low))) return v;
    }

    // If doing nothing at all would still be too good, one of the moves surely is.
    if (mayPass && !check && deep >= 3 && high < WON && b.fight > 2 && weigh(b) >= high) {
      const { passed } = b;
      b.pass();
      path.push(0);
      const value = -this.look(deep - 3, -high, 1 - high, ply + 1, false);
      path.pop();
      b.pass();
      b.passed = passed;
      if (this.spent) return 0;
      if (value >= high) return value >= WON ? high : value;
    }

    let [top, best, tried] = [-INFINITE, 0, 0];
    const floor = low;
    path.push(key);
    for (const m of this.order(b.moves(), first, ply)) {
      const quiet = !b.at[to(m)] && !becomes(m);
      if (!b.play(m)) continue;
      tried++;
      let value: number;
      if (tried === 1) value = -this.look(deep - 1, -high, -low, ply + 1, true);
      else {
        // Later moves get a quick look first, and a full one only if they surprise.
        const less = quiet && !check && deep >= 3 && tried > 4 ? (tried > 12 ? 2 : 1) : 0;
        value = -this.look(deep - 1 - less, -low - 1, -low, ply + 1, true);
        if (value > low && (less || value < high) && !this.spent) value = -this.look(deep - 1, -high, -low, ply + 1, true);
      }
      b.back();
      if (this.spent) return path.pop(), 0;
      if (value > top) (top = value), (best = m);
      if (value > low) low = value;
      if (low >= high) {
        if (quiet) {
          if (this.killers[ply * 2] !== m) (this.killers[ply * 2 + 1] = this.killers[ply * 2]), (this.killers[ply * 2] = m);
          this.history[b.at[from(m)] * 128 + to(m)] += deep * deep;
        }
        break;
      }
    }
    path.pop();
    if (!tried) return check ? ply - MATE : 0;
    this.keys[slot] = mark;
    this.best[slot] = best;
    this.value[slot] = top;
    this.how[slot] = (Math.min(deep, 60) << 2) | (top >= high ? LEAST : top > floor ? EXACT : MOST);
    return top;
  }

  /** The best of `legal`, and what it is worth. `blur` misjudges each move by up to that much. */
  think(legal: Ply[], { budget, ahead }: { budget: number; ahead: number }, rng: Rng, blur = 0): { move: Ply; value: number; deep: number } {
    this.left = budget;
    // Shuffled first, so that moves it can't tell apart are not always played in the same order.
    let line = this.order(rng.shuffle(legal), 0, 0);
    let answer = { move: line[0], value: 0, deep: 0 };
    for (let deep = 1; deep <= ahead && !this.spent; deep++) {
      let low = -INFINITE;
      let best = 0;
      for (const [i, m] of line.entries()) {
        this.b.play(m);
        let value: number;
        if (blur) value = -this.look(deep - 1, -INFINITE, INFINITE, 1, true) + (rng.next() * 2 - 1) * blur;
        else {
          value = i ? -this.look(deep - 1, -low - 1, -low, 1, true) : -this.look(deep - 1, -INFINITE, INFINITE, 1, true);
          if (i && value > low && !this.spent) value = -this.look(deep - 1, -INFINITE, -low, 1, true);
        }
        this.b.back();
        if (this.spent) break;
        if (value > low) (low = value), (best = m);
      }
      // A depth cut short still counts where it got past the move it thought best: it only stops at one it proved better.
      if (best) (answer = { move: best, value: low, deep }), (line = [best, ...line.filter((m) => m !== best)]);
      if (Math.abs(low) > WON) break;
    }
    return answer;
  }
}

/** What a bot does with its turn. It claims or takes a draw when it isn't ahead, and never gives up. */
export function choose(o: { board: Board; legal: Ply[]; positions: number[]; offered: boolean; mayClaim: boolean }, rng: Rng, difficulty: BotDifficulty): Ply | 'accept' | 'claim' {
  const easy = difficulty === 'easy';
  const { move, value } = new Thinker(o.board, o.positions).think([...o.legal], LEVELS[difficulty], rng, easy ? BLUR : 0);
  if (o.mayClaim && value <= 0) return 'claim';
  if (o.offered && value <= -40) return 'accept';
  return easy && rng.next() < SLIP ? o.legal[rng.int(o.legal.length)] : move;
}
