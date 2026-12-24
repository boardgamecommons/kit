// What a man is worth to the bots, by its kind and the square it stands on: once for a full board and once for an empty one, in hundredths of a
// pawn. The board keeps the sums as men move, so weighing a position costs next to nothing.

/** Kinds as numbers. A black man is his kind plus 8. */
export const [PAWN, KNIGHT, BISHOP, ROOK, QUEEN, KING] = [1, 2, 3, 4, 5, 6];
export const BLACK = 8;

/** How much of the fight each kind carries. All of them together make 24, a full board. */
export const FIGHT = [0, 0, 1, 1, 2, 4, 0, 0, 0, 0, 1, 1, 2, 4, 0, 0];

/** How far from the middle a file or a rank is: 3 in the middle, 0 at the edge. */
const inner = (k: number) => Math.min(k, 7 - k);

/** [early, late] for a White man on file x, with `up` ranks behind him. */
const WORTH: ((x: number, up: number) => [number, number])[] = [
  () => [0, 0],
  // Pawns: hold the middle early, run late.
  (x, up) => [82 + [0, 0, 2, 8, 16, 26, 40, 0][up] + (up > 1 && up < 6 ? [-8, -4, 6, 14][inner(x)] : up === 1 && inner(x) === 3 ? -14 : 0), 100 + [0, 0, 4, 14, 32, 62, 105, 0][up]],
  (x, up) => [325 + 9 * (inner(x) + inner(up)) - 32 + (up === 0 ? -8 : up > 3 && up < 6 ? 10 : 0), 290 + 8 * (inner(x) + inner(up)) - 26],
  (x, up) => [345 + 5 * (inner(x) + inner(up)) - 14 + (up === 0 ? -12 : 0) + (up === 1 && inner(x) === 1 ? 12 : 0), 305 + 4 * (inner(x) + inner(up)) - 10],
  (x, up) => [475 + (up === 6 ? 22 : 0) + (up === 0 ? [-6, -4, 2, 8][inner(x)] : 0), 520 + (up === 6 ? 12 : 0)],
  (x, up) => [1000 + 2 * (inner(x) + inner(up)) - (up > 1 && up < 6 ? 6 : 0), 950 + 8 * (inner(x) + inner(up)) - 24],
  // The king hides in a corner early, and walks to the middle late.
  (x, up) => [up === 0 ? [22, 30, 2, -8][inner(x)] : -18 - 16 * Math.min(up, 4), 11 * (inner(x) + inner(up)) - 34],
];

/** Read at `man * 128 + square`: a White man adds, a Black one takes away. */
export const EARLY = new Int16Array(16 * 128);
export const LATE = new Int16Array(16 * 128);
for (let kind = PAWN; kind <= KING; kind++)
  for (let y = 0; y < 8; y++)
    for (let x = 0; x < 8; x++) {
      const [early, late] = WORTH[kind](x, 7 - y);
      const [white, black] = [kind * 128 + y * 16 + x, (kind + BLACK) * 128 + (7 - y) * 16 + x];
      [EARLY[white], LATE[white], EARLY[black], LATE[black]] = [early, late, -early, -late];
    }
