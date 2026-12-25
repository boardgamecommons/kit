// A deeper bot than `search`, for a game that can play a move on one board and take it back: Shogi, Chinese chess and their relatives. It reads
// ahead one move deeper at a time, and past that only what is taken, until the board is quiet. It stops after a set amount of work and never
// looks at a clock, so a replay plays the same moves on any machine.
import type { Rng } from '@boardgamecommons/core';

/** One board, played on in place. Moves are whole numbers above 0. */
export interface Ground {
  /** A whole number that stands for the position, whose turn it is included. Use all 53 bits: 32 hashed ones times 2 ** 21, plus 21 more. */
  key(): number;
  /** What whoever is to move could play. It may list moves that `play` refuses. `loud` keeps to taking and promoting, except in check, when it
   * lists every way out. */
  moves(loud: boolean): number[];
  /** Plays a move, and hands over the turn. False when the rules forbid it: the board is then as it was. */
  play(move: number): boolean;
  /** Takes the last move back. */
  back(): void;
  /** Whether whoever is to move is in check. */
  check(): boolean;
  /** Hands over the turn without a move. Doing it twice changes nothing. Leave it out where having to move is often bad. */
  pass?(): void;
  /** How good the position is for whoever is to move, in any unit where winning is worth under 29,000. Far outside `low` to `high` a rough
   * answer does. */
  weigh(low: number, high: number): number;
  /** What a move gains at once by taking or promoting. 0 for a quiet one. */
  gain(move: number): number;
  /** What the piece that moves is worth, so that the cheapest takes first. */
  risk(move: number): number;
  /** A number below 8,192 for this piece going to this place, so that what works once is tried early again. */
  habit(move: number): number;
  /** Whether a move that takes something plainly loses more than it gains, and needn't be played out. */
  foolish?(move: number): boolean;
}

export interface PonderOptions {
  /** How much work it may do, in units of about 10 µs on the hosted engine. This is the bot's strength, and its time: measure your slowest position on the hosted engine. */
  budget: number;
  /** Moves ahead at most, not counting what is taken after that. Default 30. */
  ahead?: number;
  /** Misjudges each move by up to this much, for an easy bot. */
  blur?: number;
  /** The `key()` of every position so far, this one last, and whether each was check: one that comes up again counts as a draw. */
  past?: readonly { key: number; check: boolean }[];
  /** A player who gives check with every move of a repetition loses, as in Shogi and Chinese chess. */
  perpetualLoses?: boolean;
  /** How far ahead one side must be before a small loss can't matter: about what a pawn is worth. Default 100. */
  pawn?: number;
  rng: Rng;
}

const MATE = 30_000;
/** Past this, a value counts the moves to the end. */
const WON = MATE - 1000;
const INFINITE = 32_000;
/** The sides of a stored result: exact, at least, at most. */
const [EXACT, LEAST, MOST] = [1, 2, 3];
const SLOTS = 1 << 14;

class Reader {
  left: number;
  spent = false;
  private readonly g: Ground;
  private readonly pawn: number;
  private readonly perpetualLoses: boolean;
  /** Positions already looked at, by their keys. */
  private readonly keys = new Float64Array(SLOTS);
  private readonly best = new Int32Array(SLOTS);
  private readonly value = new Int16Array(SLOTS);
  private readonly how = new Uint8Array(SLOTS);
  /** Quiet moves that were too good for the other player to allow, by how far ahead, and by where they go. */
  private readonly killers = new Int32Array(160);
  private readonly history = new Int32Array(8192);
  /** Every position on the way here, to see one come up again. */
  private readonly path: number[] = [];
  private readonly checks: boolean[] = [];

  constructor(g: Ground, o: PonderOptions) {
    this.g = g;
    this.left = o.budget;
    this.pawn = o.pawn ?? 100;
    this.perpetualLoses = o.perpetualLoses ?? false;
    for (const p of o.past ?? []) this.enter(p.key, p.check);
    // The position itself is entered again when it is looked at.
    this.leave();
  }
  enter(key: number, check: boolean): void {
    this.path.push(key);
    this.checks.push(check);
  }
  leave(): void {
    this.path.pop();
    this.checks.pop();
  }

  /** Marks moves by how much they promise: the best one known, then the most taken with the least, then what worked elsewhere. */
  mark(moves: number[], first: number, ply: number): number[] {
    const { g, history } = this;
    const [one, two] = [this.killers[ply * 2], this.killers[ply * 2 + 1]];
    const marks: number[] = [];
    for (let i = 0; i < moves.length; i++) {
      const m = moves[i];
      const gain = m === first ? 0 : g.gain(m);
      marks[i] = m === first ? 1e9 : gain ? 1e8 + gain * 16 - g.risk(m) : m === one ? 8e7 : m === two ? 7e7 : history[g.habit(m)];
    }
    return marks;
  }
  /** Brings the most promising of the moves from `i` on to `i`. Most lists are never read to their end, so they are never sorted. */
  next(moves: number[], marks: number[], i: number): number {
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
  private settle(low: number, high: number, ply: number, deep: number): number {
    const { g } = this;
    this.left -= 4;
    if (this.left <= 0) {
      this.spent = true;
      return 0;
    }
    const check = g.check();
    // Checks and answers could go on for ever, so past a point a check is weighed like anything else.
    const forced = check && deep > -4;
    const now = forced ? ply - MATE : g.weigh(low, high);
    if (!forced) {
      if (now >= high || deep < -12) return now;
      if (now > low) low = now;
    }
    let top = now;
    const moves = g.moves(true);
    const marks = this.mark(moves, 0, ply);
    this.left -= 8 + ((moves.length * 3) >> 3);
    for (let i = 0; i < moves.length; i++) {
      const m = this.next(moves, marks, i);
      if (!forced) {
        // Not worth looking at: even this much more would leave it behind.
        const gain = g.gain(m);
        if (!gain || now + gain + this.pawn * 1.5 < low) continue;
        if (g.foolish?.(m)) continue;
      }
      this.left -= 3;
      if (!g.play(m)) continue;
      const value = -this.settle(-high, -low, ply + 1, deep - 1);
      g.back();
      if (this.spent) return 0;
      if (value > top) top = value;
      if (value > low) low = value;
      if (low >= high) break;
    }
    return top;
  }

  /** What a position that has come up before is worth, or null for a new one. */
  private again(key: number, check: boolean): number | null {
    const { path, checks } = this;
    for (let i = path.length - 4; i >= 0; i -= 2) {
      if (path[i] !== key) continue;
      if (this.perpetualLoses) {
        let mine = check;
        for (let k = path.length - 2; k > i && mine; k -= 2) mine = checks[k];
        if (mine) return WON - 200;
        let theirs = true;
        for (let k = path.length - 1; k > i && theirs; k -= 2) theirs = checks[k];
        if (theirs) return 200 - WON;
      }
      return 0;
    }
    return null;
  }

  look(deep: number, low: number, high: number, ply: number, mayPass: boolean): number {
    const { g, pawn } = this;
    const check = g.check();
    if (check) deep++;
    if (deep <= 0 || ply > 70) return this.settle(low, high, ply, 0);
    const key = g.key();
    const again = this.again(key, check);
    if (again !== null) return again;
    this.left -= 4;
    if (this.left <= 0) {
      this.spent = true;
      return 0;
    }

    const slot = (key / 0x200000) & (SLOTS - 1);
    const known = this.keys[slot] === key;
    const first = known ? this.best[slot] : 0;
    if (known && this.how[slot] >> 2 >= deep) {
      const v = this.value[slot];
      const how = this.how[slot] & 3;
      // Wins and losses are kept as moves from the start, so they are only a guide to order.
      if (Math.abs(v) < WON - 300 && (how === EXACT || (how === LEAST ? v >= high : v <= low))) return v;
    }

    // Near the end of the line, a side far ahead stays ahead, and a side far behind won't catch up with a quiet move.
    const close = !check && deep <= 3 && high - low === 1;
    const now = close ? g.weigh(low, high) : 0;
    if (close && Math.abs(high) < WON - 300 && now - 1.5 * pawn * deep >= high) return now;
    const lost = close && deep <= 2 && low > -WON && now + pawn * (0.6 + 1.6 * deep) <= low;
    // If doing nothing at all would still be too good, one of the moves surely is.
    if (g.pass && mayPass && !check && deep >= 3 && high < WON && g.weigh(high - 1, high) >= high) {
      g.pass();
      this.enter(-1, false);
      const value = -this.look(deep - 3, -high, 1 - high, ply + 1, false);
      this.leave();
      g.pass();
      if (this.spent) return 0;
      if (value >= high) return value >= WON ? high : value;
    }

    let top = -INFINITE;
    let best = 0;
    let tried = 0;
    const floor = low;
    this.enter(key, check);
    const moves = g.moves(false);
    const marks = this.mark(moves, first, ply);
    this.left -= 8 + ((moves.length * 3) >> 3);
    // Once nothing is left with any promise, the order they come in will do.
    let promising = true;
    for (let i = 0; i < moves.length; i++) {
      const m = promising ? this.next(moves, marks, i) : moves[i];
      if (marks[i] === 0) promising = false;
      const quiet = marks[i] < 1e8;
      this.left -= 3;
      if (!g.play(m)) continue;
      tried++;
      // A check is never too quiet to look at.
      if (tried > 1 && !check && quiet && (lost || (deep <= 2 && tried > 6 + deep * 10 && low > -WON)) && !g.check()) {
        g.back();
        if (lost && now > top) top = now;
        continue;
      }
      let value: number;
      if (tried === 1) value = -this.look(deep - 1, -high, -low, ply + 1, true);
      else {
        // Later moves get a quick look first, and a full one only if they surprise.
        const less = quiet && !check && deep >= 3 && tried > 4 ? (tried > 14 ? 2 : 1) : 0;
        value = -this.look(deep - 1 - less, -low - 1, -low, ply + 1, true);
        if (value > low && (less || value < high) && !this.spent) value = -this.look(deep - 1, -high, -low, ply + 1, true);
      }
      g.back();
      if (this.spent) {
        this.leave();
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
          this.history[g.habit(m)] += deep * deep;
        }
        break;
      }
    }
    this.leave();
    if (!tried) return ply - MATE;
    if (top === -INFINITE) top = floor;
    this.keys[slot] = key;
    this.best[slot] = best;
    this.value[slot] = top;
    this.how[slot] = (Math.min(deep, 60) << 2) | (top >= high ? LEAST : top > floor ? EXACT : MOST);
    return top;
  }
}

/** The best of `legal`, what it is worth to whoever is to move, and how many moves ahead it looked. A player with no move at all loses. Equal
 * moves are picked between by `rng`. Undefined where there is none. */
export function ponder(ground: Ground, legal: readonly number[], options: PonderOptions): { move: number; value: number; deep: number } | undefined {
  if (!legal.length) return undefined;
  const { ahead = 30, blur = 0, rng } = options;
  const reader = new Reader(ground, options);
  let line = rng.shuffle([...legal]);
  const marks = reader.mark(line, 0, 0);
  for (let i = 0; i < line.length; i++) reader.next(line, marks, i);
  let answer = { move: line[0], value: 0, deep: 0 };
  reader.enter(ground.key(), ground.check());
  for (let deep = 1; deep <= ahead && !reader.spent; deep++) {
    let low = -INFINITE;
    let best = 0;
    for (const [i, m] of line.entries()) {
      ground.play(m);
      let value: number;
      if (blur) value = -reader.look(deep - 1, -INFINITE, INFINITE, 1, true) + (rng.next() * 2 - 1) * blur;
      else {
        value = i ? -reader.look(deep - 1, -low - 1, -low, 1, true) : -reader.look(deep - 1, -INFINITE, INFINITE, 1, true);
        if (i && value > low && !reader.spent) value = -reader.look(deep - 1, -INFINITE, -low, 1, true);
      }
      ground.back();
      if (reader.spent) break;
      if (value > low) (low = value), (best = m);
    }
    // A depth cut short still counts where it got past the move it thought best: it only stops at one it proved better.
    if (best) (answer = { move: best, value: low, deep }), (line = [best, ...line.filter((m) => m !== best)]);
    if (Math.abs(low) > WON) break;
  }
  return answer;
}
