// The Reversi bots look a few moves ahead. Corners can never be turned back, squares beside an empty corner give it away, and having more
// moves to choose from than the other player is worth more than having more discs, until the last few squares, which hard plays out in full.
import type { BotDifficulty, Rng } from '@boardgamecommons/core';
import { after, flips, N, openSquares, type Cells, type Side } from './board.ts';

/** Moves looked ahead, and the empty squares left at which a bot plays the game out to the end. */
const DEPTH = { easy: { ahead: 1, out: 0 }, normal: { ahead: 2, out: 4 }, hard: { ahead: 4, out: 8 } } as const;
/** The chance that easy plays any legal move. */
const SLIP = 0.3;
/** Positions weighed for one move at most: it holds the busiest boards inside the sandbox's second. */
const MOST = 1500;

const CORNERS = [0, N - 1, N * (N - 1), N * N - 1];
/** The squares beside each corner: along the two edges, then diagonally. */
const BESIDE = CORNERS.map((c) => {
  const [dx, dy] = [c % N ? -1 : 1, c >= N * (N - 1) ? -N : N];
  return [c + dx, c + dy, c + dx + dy];
});

/** How good a position is for `side`, who has `mine` moves to choose from. */
function weigh(cells: Cells, side: Side, mine: number): number {
  const of = (i: number) => (cells[i] === 0 ? 0 : cells[i] === side ? 1 : -1);
  let worth = 6 * (mine - openSquares(cells, (3 - side) as Side).length);
  for (let k = 0; k < 4; k++) {
    if (cells[CORNERS[k]]) worth += 70 * of(CORNERS[k]);
    else worth -= 14 * (of(BESIDE[k][0]) + of(BESIDE[k][1])) + 28 * of(BESIDE[k][2]);
  }
  for (let i = 2; i < N - 2; i++) worth += 4 * (of(i) + of(N * (N - 1) + i) + of(i * N) + of(i * N + N - 1));
  return worth;
}

function lead(cells: Cells, side: Side): number {
  let n = 0;
  for (const c of cells) n += c === side ? 1 : c ? -1 : 0;
  return n;
}

export function chooseSquare(cells: Cells, side: Side, rng: Rng, difficulty: BotDifficulty): number {
  const open = openSquares(cells, side);
  if (open.length === 1 || (difficulty === 'easy' && rng.next() < SLIP)) return open[rng.int(open.length)];
  let left = MOST;
  /** The best `who` can do from here, looking `depth` moves further. Stops early on a branch the other player would never allow. */
  const search = (at: Cells, who: Side, depth: number, low: number, high: number, passed: boolean): number => {
    const moves = openSquares(at, who);
    if (!moves.length) {
      if (passed) return 1000 * lead(at, who);
      return -search(at, (3 - who) as Side, depth, -high, -low, true);
    }
    left--;
    if (depth <= 0 || left <= 0) return weigh(at, who, moves.length);
    // Corners first: the sooner a strong answer is seen, the less there is to look at.
    if (depth > 1) moves.sort((a, b) => Number(CORNERS.includes(b)) - Number(CORNERS.includes(a)));
    for (const i of moves) {
      const value = -search(after(at, i, who, flips(at, i, who)), (3 - who) as Side, depth - 1, -high, -low, false);
      if (value > low) low = value;
      if (low >= high) break;
    }
    return low;
  };
  const empty = cells.filter((c) => !c).length;
  const { ahead, out } = DEPTH[difficulty];
  const depth = empty <= out ? empty : ahead;
  let [best, top] = [open[0], -Infinity];
  // Shuffled, so that equal moves are not always the same one.
  for (const i of rng.shuffle(open)) {
    const value = -search(after(cells, i, side, flips(cells, i, side)), (3 - side) as Side, depth - 1, -Infinity, -top, false);
    if (value > top) [best, top] = [i, value];
  }
  return best;
}
