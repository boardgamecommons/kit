// The Chess bots read ahead: every reply to every move, one move deeper at a time, and past that only what is taken, until the board is quiet.
// They stop after a set amount of work and never look at a clock, so a replay plays the same moves on any machine.
// Tabletop's `search` copies a position for every move. This one plays each move and takes it back on one board, and won 97.5% of 400 games
// against `search` given the same time on the hosted engine.
import type { BotDifficulty, Rng } from '@boardgamecommons/core';
import { BISHOP, BLACK, from, PAWN, ROOK, to, type Board, type Ply } from './board.ts';

/** How much work one move may take, and how many moves ahead it may look. A unit of work is about 10 µs on the hosted engine, so hard uses about
 * 600 of the 1,000 ms it has, whatever the position. */
export const LEVELS = { easy: { budget: 8000, ahead: 1 }, normal: { budget: 12000, ahead: 2 }, hard: { budget: 60000, ahead: 30 } } as const;
/** Easy sometimes plays any move at all, and misjudges the rest by up to this much, in hundredths of a pawn. */
const SLIP = 0.05;
const BLUR = 40;

const MATE = 30000;
const WON = MATE - 1000;
const INFINITE = 32000;
/** What a man is worth when it is taken, for looking at the best captures first. */
const PRICE = [0, 100, 320, 340, 500, 950, 2000];

/** What each pawn gains by being past every pawn that could stop it, by how far on it is. */
const PAST = [0, 4, 6, 12, 24, 42, 70, 0];
/** The most that anything but men and squares is likely to add up to. */
const MARGIN = 160;
const SHAPES = 256;

/** Weighs positions. The pawns change seldom, so what they add up to is kept. */
class Scales {
  private readonly keys = new Int32Array(SHAPES);
  private readonly early = new Int16Array(SHAPES);
  private readonly late = new Int16Array(SHAPES);
  /** For each shape, side and file: how far on the rearmost pawn is, or 0 without one. */
  private readonly rear = new Uint8Array(SHAPES * 16);
  private readonly front = new Uint8Array(16);

  /** Looks at the pawns alone, and says where the answer is kept. */
  private shape(b: Board): number {
    const slot = b.pawns & (SHAPES - 1);
    const mark = b.pawns | 1;
    if (this.keys[slot] === mark) return slot;
    this.keys[slot] = mark;
    const { rear, front } = this;
    const at0 = slot * 16;
    rear.fill(0, at0, at0 + 16);
    front.fill(0);
    let early = 0;
    let late = 0;
    for (let side = 0; side < 2; side++) {
      const men = b.men[side];
      const sign = side ? -1 : 1;
      for (let k = 0; k < b.count[side]; k++) {
        const sq = men[k];
        if ((b.at[sq] & 7) !== PAWN) continue;
        const f = side * 8 + (sq & 7);
        const up = side ? sq >> 4 : 7 - (sq >> 4);
        // Two on one file get in each other's way.
        if (rear[at0 + f]) (early -= sign * 10), (late -= sign * 18);
        if (!rear[at0 + f] || up < rear[at0 + f]) rear[at0 + f] = up;
        if (up > front[f]) front[f] = up;
      }
    }
    for (let f = 0; f < 16; f++) {
      const up = front[f];
      if (!up) continue;
      const own = at0 + (f & 8);
      const foe = at0 + 8 - (f & 8);
      const x = f & 7;
      const sign = f & 8 ? -1 : 1;
      // Alone, or past every pawn that could stop it.
      if (!(x > 0 && rear[own + x - 1]) && !(x < 7 && rear[own + x + 1])) (early -= sign * 12), (late -= sign * 12);
      let past = true;
      for (let g = x > 0 ? x - 1 : 0; g <= x + 1 && g < 8; g++) if (rear[foe + g] && 7 - rear[foe + g] > up) past = false;
      if (past) (early += sign * PAST[up]), (late += sign * 2 * PAST[up]);
    }
    this.early[slot] = early;
    this.late[slot] = late;
    return slot;
  }

  /** How good the position is for the player to move. Far outside `low` to `high` a rough answer does. */
  weigh(b: Board, low: number, high: number): number {
    const fight = b.fight < 24 ? b.fight : 24;
    const rough = ((b.early * fight + b.late * (24 - fight)) / 24) | 0;
    const guess = (b.side ? -rough : rough) + 10;
    if (guess >= high + MARGIN || guess <= low - MARGIN) return guess;
    const slot = this.shape(b);
    const { rear } = this;
    const { at } = b;
    let early = b.early + this.early[slot];
    let late = b.late + this.late[slot];
    for (let side = 0; side < 2; side++) {
      const sign = side ? -1 : 1;
      const men = b.men[side];
      const own = slot * 16 + side * 8;
      const foe = slot * 16 + 8 - side * 8;
      if (b.of[BISHOP + side * BLACK] > 1) (early += sign * 25), (late += sign * 45);
      const rook = ROOK + side * BLACK;
      for (let left = b.of[rook], k = 0; left > 0; k++) {
        const sq = men[k];
        if (at[sq] !== rook) continue;
        left--;
        // A rook likes a file without pawns.
        if (!rear[own + (sq & 7)]) early += sign * (rear[foe + (sq & 7)] ? 12 : 26);
      }
      // A king at home wants pawns in front of him.
      const king = b.kings[side];
      if (fight > 8 && (side ? king >> 4 : 7 - (king >> 4)) < 2)
        for (let d = -1; d < 2; d++) {
          const x = (king & 7) + d;
          if (x >= 0 && x < 8 && (!rear[own + x] || rear[own + x] > 2)) early -= sign * 16;
        }
    }
    const worth = ((early * fight + late * (24 - fight)) / 24) | 0;
    return (b.side ? -worth : worth) + 10;
  }
}

/** The sides of a stored result: exact, at least, at most. */
const [EXACT, LEAST, MOST] = [1, 2, 3];
const SLOTS = 1 << 13;

export class Thinker {
  /** Work left, in units of about 10 µs: what each step takes off was measured on the hosted engine. */
  private left = 0;
  private spent = false;
  private readonly b: Board;
  private readonly scales = new Scales();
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

  /** Marks moves by how much they promise: the best one known, then the most taken with the least, then what worked elsewhere. */
  private mark(moves: Ply[], first: Ply, ply: number): number[] {
    const { at } = this.b;
    const { history } = this;
    const one = this.killers[ply * 2];
    const two = this.killers[ply * 2 + 1];
    const marks: number[] = [];
    for (let i = 0; i < moves.length; i++) {
      const m = moves[i];
      const z = (m >> 7) & 127;
      if (m === first) marks[i] = 1e9;
      else if (at[z] || (m >> 14) & 7) marks[i] = 1e8 + (PRICE[at[z] & 7] + PRICE[(m >> 14) & 7]) * 32 - PRICE[at[m & 127] & 7];
      else if (m === one) marks[i] = 8e7;
      else if (m === two) marks[i] = 7e7;
      else marks[i] = history[at[m & 127] * 128 + z];
    }
    return marks;
  }

  /** Brings the most promising of the moves from `i` on to `i`. Most lists are never read to their end, so they are never sorted. */
  private next(moves: Ply[], marks: number[], i: number): Ply {
    let top = i;
    let mark = marks[i];
    for (let j = i + 1; j < marks.length; j++)
      if (marks[j] > mark) {
        top = j;
        mark = marks[j];
      }
    const m = moves[top];
    if (top !== i) {
      moves[top] = moves[i];
      marks[top] = marks[i];
      moves[i] = m;
      marks[i] = mark;
    }
    return m;
  }

  /** Plays out what can be taken, then weighs. Nobody has to go on taking. */
  private settle(low: number, high: number, ply: number): number {
    const { b } = this;
    this.left -= 1 + ((b.count[0] + b.count[1]) >> 3);
    if (this.left <= 0) {
      this.spent = true;
      return 0;
    }
    const check = b.check();
    const now = check ? ply - MATE : this.scales.weigh(b, low, high);
    if (!check) {
      if (now >= high) return now;
      if (now > low) low = now;
    }
    let top = now;
    const moves = b.moves(!check);
    const marks = this.mark(moves, 0, ply);
    this.left -= 1 + ((b.count[b.side] + moves.length) >> 1);
    for (let i = 0; i < moves.length; i++) {
      const m = this.next(moves, marks, i);
      // Not worth looking at: even this much more would leave it behind, and so would anything after it.
      if (!check && now + (PRICE[b.at[(m >> 7) & 127] & 7] + PRICE[(m >> 14) & 7] || PRICE[PAWN]) + 150 < low) break;
      // Nor is a dear man for a cheap one that a pawn is guarding.
      if (!check && !((m >> 14) & 7)) {
        const z = (m >> 7) & 127;
        const pawn = b.side ? PAWN : PAWN + BLACK;
        const back = b.side ? 16 : -16;
        if (PRICE[b.at[m & 127] & 7] > PRICE[b.at[z] & 7] + 50 && b.at[z] && (b.at[z + back - 1] === pawn || b.at[z + back + 1] === pawn)) continue;
      }
      this.left -= 2;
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
    const check = b.check();
    if (check) deep++;
    if (deep <= 0 || ply > 60) return this.settle(low, high, ply);
    if (b.quiet >= 100 || (b.fight < 3 && b.dead())) return 0;
    const { key } = b;
    // Only positions since something last changed for good can come up again, and only with the same player to move.
    for (let i = path.length - 4, stop = Math.max(0, path.length - b.quiet); i >= stop; i -= 2) if (path[i] === key) return 0;
    this.left -= 4;
    if (this.left <= 0) {
      this.spent = true;
      return 0;
    }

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

    // Near the end of the line, a side far ahead stays ahead, and a side far behind won't catch up with a quiet move.
    const close = !check && deep <= 3 && high - low === 1;
    const now = close ? this.scales.weigh(b, low, high) : 0;
    if (close && high < WON && now - 90 * deep >= high) return now;
    const lost = close && deep <= 2 && low > -WON && now + 60 + 110 * deep <= low;
    // If doing nothing at all would still be too good, one of the moves surely is.
    if (mayPass && !check && deep >= 3 && high < WON && b.fight > 2 && this.scales.weigh(b, high - 1, high) >= high) {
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

    let top = -INFINITE;
    let best = 0;
    let tried = 0;
    const floor = low;
    path.push(key);
    const moves = b.moves();
    const marks = this.mark(moves, first, ply);
    this.left -= 3 + (moves.length >> 2);
    // Once nothing is left with any promise, the order they come in will do.
    let promising = true;
    for (let i = 0; i < moves.length; i++) {
      const m = promising ? this.next(moves, marks, i) : moves[i];
      if (marks[i] === 0) promising = false;
      this.left -= 2;
      const quiet = !b.at[(m >> 7) & 127] && !((m >> 14) & 7);
      if (!b.play(m)) continue;
      tried++;
      if (lost && quiet && tried > 1 && !b.check()) {
        b.back();
        if (now > top) top = now;
        continue;
      }
      let value: number;
      if (tried === 1) value = -this.look(deep - 1, -high, -low, ply + 1, true);
      else {
        // Later moves get a quick look first, and a full one only if they surprise.
        const less = quiet && !check && deep >= 3 && tried > 4 ? (tried > 12 ? 2 : 1) : 0;
        value = -this.look(deep - 1 - less, -low - 1, -low, ply + 1, true);
        if (value > low && (less || value < high) && !this.spent) value = -this.look(deep - 1, -high, -low, ply + 1, true);
      }
      b.back();
      if (this.spent) {
        path.pop();
        return 0;
      }
      if (value > top) {
        top = value;
        best = m;
      }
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
    let line = rng.shuffle(legal);
    const marks = this.mark(line, 0, 0);
    for (let i = 0; i < line.length; i++) this.next(line, marks, i);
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

/** What a level would play here, and what it thinks that is worth. */
export const search = (board: Board, positions: readonly number[], difficulty: BotDifficulty, rng: Rng) =>
  new Thinker(board, positions).think(board.legal(), LEVELS[difficulty], rng, difficulty === 'easy' ? BLUR : 0);

/** What a bot does with its turn. It claims or takes a draw when it isn't ahead, and never gives up. */
export function choose(o: { board: Board; legal: Ply[]; positions: number[]; offered: boolean; mayClaim: boolean }, rng: Rng, difficulty: BotDifficulty): Ply | 'accept' | 'claim' {
  const { move, value } = search(o.board, o.positions, difficulty, rng);
  if (o.mayClaim && value <= 0) return 'claim';
  if (o.offered && value <= -40) return 'accept';
  return difficulty === 'easy' && rng.next() < SLIP ? o.legal[rng.int(o.legal.length)] : move;
}
