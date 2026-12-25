// What a piece is worth to the bots, on the board and in hand, in hundredths of a pawn. The board keeps the sum as pieces move, so weighing a
// position starts from an answer that is already there.

/** Kinds as numbers. A promoted piece is its kind plus 8, and one of the second player's is that plus 16. */
export const [PAWN, LANCE, KNIGHT, SILVER, GOLD, BISHOP, ROOK, KING] = [1, 2, 3, 4, 5, 6, 7, 8];
export const PROMOTED = 8;
export const SECOND = 16;

/** By kind, promoted ones from 9 on. There is no promoted gold. */
export const PRICE = [0, 100, 300, 330, 460, 520, 780, 960, 0, 480, 470, 480, 500, 0, 1050, 1300];
/** In hand, where it may go anywhere, a piece is worth a little more. */
export const HELD = [0, 112, 330, 350, 500, 570, 860, 1060];
/** What taking each kind gains: it leaves one side and comes back on the other. */
export const TAKEN = PRICE.map((worth, kind) => worth + (HELD[kind & 7] ?? 0));

const near = (a: number, b: number) => Math.abs(a - b);
/** What standing on file x (0 at the left), with `up` ranks behind it, adds for the first player. */
const PLACE: ((x: number, up: number) => number)[] = [
  () => 0,
  // The rook's and the bishop's pawns go first, and the king's and the edges' can wait.
  (x, up) => [0, 0, 0, x === 7 ? 14 : x === 2 ? 12 : x === 3 || x === 5 ? 6 : 2, x === 7 ? 26 : 8, 20, 34, 40, 0][up],
  (_, up) => up * 2,
  (x, up) => (up > 2 ? 12 : up * 6) - (x === 0 || x === 8 ? 12 : 0),
  // Silvers come forward in the middle, and golds stay near the king.
  (x, up) => [-10, 4, 14, 20, 24, 20, 16, 10, 0][up] - near(x, 4) * 2,
  (x, up) => [-6, 12, 8, 4, 2, 4, 10, 12, 0][up] - near(x, 3) * 2,
  (x, up) => (up > 2 ? 10 : 0) - (x === 0 || x === 8 ? 10 : 0),
  (_, up) => (up > 5 ? 40 : 0),
  // The king walks to the corner away from the rook.
  (x, up) => (up === 0 ? [30, 44, 30, 12, 0, -6, 4, -10, -20][x] : up === 1 ? [30, 54, 46, 18, -8, -16, 2, -14, -20][x] : -30 * up),
];
const gold = (x: number, up: number) => [0, 4, 8, 12, 18, 26, 34, 30, 10][up] - near(x, 4) * 3;
for (let kind = PAWN; kind <= SILVER; kind++) PLACE[kind + PROMOTED] = gold;
PLACE[BISHOP + PROMOTED] = PLACE[ROOK + PROMOTED] = (x, up) => up * 3 - near(x, 4) * 2;

/** Read at `man * 256 + square`: the first player's piece adds, the second's takes away. */
export const WORTH = new Int16Array(32 * 256);
for (let kind = 1; kind < 16; kind++)
  if (PLACE[kind])
    for (let y = 0; y < 9; y++)
      for (let x = 0; x < 9; x++) {
        const worth = PRICE[kind] + PLACE[kind](x, 8 - y);
        WORTH[kind * 256 + (y + 2) * 16 + x] = worth;
        WORTH[(kind + SECOND) * 256 + (10 - y) * 16 + 8 - x] = -worth;
      }
