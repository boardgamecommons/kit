// What a position is worth: a small neural network that learnt by playing itself (scripts/backgammon-train.ts). It sees a position as the
// player who has just moved, with the other to roll, and gives the chances of winning, of winning a gammon and of losing one.
import { BAR, OFF, type Position } from './board.ts';

/** Four numbers for each point of each side, then each side's bar, checkers off and pips. */
export const INPUTS = 2 * (24 * 4 + 3);
export const HIDDEN = 40;
export const OUTPUTS = 3;
/** Inputs by hidden unit, a bias for each unit, then the outputs' own weights and biases. */
export const SIZE = INPUTS * HIDDEN + HIDDEN + (HIDDEN + 1) * OUTPUTS;
const BIAS = INPUTS * HIDDEN;
const OUT = BIAS + HIDDEN;

export type Chances = [win: number, gammon: number, lostGammon: number];
/** Points a game is worth on average, with no cube. */
export const equity = ([win, gammon, lost]: Chances): number => 2 * win - 1 + gammon - lost;

/** Adds `sign` times what `n` checkers on a side's point `i` tell the hidden units. */
function add(w: ArrayLike<number>, h: Float64Array, side: number, i: number, n: number, sign: number): void {
  if (!n) return;
  const at = side * (INPUTS / 2);
  const feed = (input: number, value: number) => {
    const row = input * HIDDEN;
    for (let k = 0; k < HIDDEN; k++) h[k] += value * w[row + k];
  };
  if (i === OFF) return feed(at + 97, (sign * n) / 15);
  feed(at + 98, (sign * n * i) / 100);
  if (i === BAR) return feed(at + 96, (sign * n) / 2);
  const first = at + (i - 1) * 4;
  feed(first, sign);
  if (n > 1) feed(first + 1, sign);
  if (n > 2) feed(first + 2, sign);
  if (n > 3) feed(first + 3, (sign * (n - 3)) / 2);
}

/** The hidden units' sums for a position, to start `changed` from. */
export function sums(w: ArrayLike<number>, p: Position): Float64Array {
  const h = new Float64Array(HIDDEN);
  for (let k = 0; k < HIDDEN; k++) h[k] = w[BIAS + k];
  for (let i = 0; i < 52; i++) add(w, h, i < 26 ? 0 : 1, i % 26, p[i], 1);
  return h;
}

/** The sums for `next`, from those of `p`. A turn touches few points, so this is much less work than starting again. */
export function changed(w: ArrayLike<number>, h: Float64Array, p: Position, next: Position): Float64Array {
  const out = h.slice();
  for (let i = 0; i < 52; i++) {
    if (p[i] === next[i]) continue;
    add(w, out, i < 26 ? 0 : 1, i % 26, p[i], -1);
    add(w, out, i < 26 ? 0 : 1, i % 26, next[i], 1);
  }
  return out;
}

/** Bends a sum into -1 to 1. */
export const bend = (x: number): number => x / (1 + Math.abs(x));

export function chances(w: ArrayLike<number>, h: Float64Array): Chances {
  const out: Chances = [0, 0, 0];
  for (let o = 0; o < OUTPUTS; o++) {
    const at = OUT + o * (HIDDEN + 1);
    let x = w[at + HIDDEN];
    for (let k = 0; k < HIDDEN; k++) x += w[at + k] * bend(h[k]);
    out[o] = 1 / (1 + Math.exp(-x));
  }
  return out;
}
