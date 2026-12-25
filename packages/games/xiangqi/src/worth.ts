// What a man is worth to the bots, by its kind and the point it stands on: once for a full board and once for an empty one, in hundredths of a
// soldier. The board keeps the sums as men move, so weighing a position costs next to nothing.

/** Kinds as numbers. A black man is his kind plus 8. */
export const [SOLDIER, ADVISOR, ELEPHANT, HORSE, CANNON, CHARIOT, GENERAL] = [1, 2, 3, 4, 5, 6, 7];
export const BLACK = 8;

/** The number of a point: ten rows of nine inside a border two deep, so a step or a horse's jump off the board always lands on one that is not
 * part of it. Row 0 is Black's home row, column 0 is on Red's left. */
export const point = (x: number, y: number) => (y + 2) * 16 + x + 3;
export const column = (at: number) => (at & 15) - 3;
export const row = (at: number) => (at >> 4) - 2;

/** How much of the fight each kind carries. All of them together make 16, a full board. */
export const FIGHT = [0, 0, 0, 0, 1, 1, 2, 0, 0, 0, 0, 0, 1, 1, 2, 0];

/** How far from the edge a file is: 4 in the middle. */
const inner = (x: number) => Math.min(x, 8 - x);

/** [early, late] for a Red man on file x, `up` rows from his own home row. */
const WORTH: ((x: number, up: number) => [number, number])[] = [
  () => [0, 0],
  // Soldiers: little before the river, much beside the palace, and spent on the last row.
  (x, up) => {
    if (up < 5) return [x === 4 ? 100 : x % 4 === 2 ? 88 + 12 * (up - 3) : 80, 95 + 5 * (up - 3)];
    if (up === 9) return [105 + 6 * inner(x), 110 + 8 * inner(x)];
    return [150 + 14 * inner(x) + [0, 22, 38, 34][up - 5], 185 + 16 * inner(x) + [0, 18, 34, 26][up - 5]];
  },
  // Advisors and elephants belong round their general.
  (x, up) => [205 + (up === 1 ? 6 : up === 2 ? -10 : 0), 190],
  (x, up) => [205 + (up === 2 && x === 4 ? 14 : up === 4 ? -4 : inner(x) === 0 ? -14 : 0), 190],
  // Horses want room, and the ground in front of the other palace.
  (x, up) => [395 + 9 * Math.min(inner(x), 3) + [-24, -14, 4, 12, 20, 30, 42, 44, 26, 2][up] - (x === 4 && up === 1 ? 45 : 0), 450 + 8 * inner(x) + [-20, -10, 0, 10, 20, 30, 38, 38, 22, 0][up]],
  // Cannons do well at home behind other men, and in the middle. They weaken as the board empties.
  (x, up) => [450 + (x === 4 ? 22 : 0) + (up === 2 ? 6 : up > 6 ? 10 : 0), 425 + 3 * inner(x) + (up < 3 ? 10 : 0)],
  (x, up) => [900 + [-20, 0, 6, 8, 14, 18, 20, 20, 24, 10][up] + (x === 0 || x === 8 ? 0 : 10) + (inner(x) > 2 ? 6 : 0), 960 + 3 * inner(x) + (up > 4 ? 10 : 0)],
  // A general at home is safest, until few are left to hurt him.
  (x, up) => [[0, -28, -60][up] + (x === 4 ? 8 : 0) || 0, [0, -8, -20][up] + (x === 4 ? 14 : 0) || 0],
];

/** Read at `man * 256 + point`: a Red man adds, a Black one takes away. */
export const EARLY = new Int16Array(16 * 256);
export const LATE = new Int16Array(16 * 256);
for (let kind = SOLDIER; kind <= GENERAL; kind++)
  for (let y = 0; y < 10; y++)
    for (let x = 0; x < 9; x++) {
      const [early, late] = WORTH[kind](x, 9 - y);
      const [red, black] = [kind * 256 + point(x, y), (kind + BLACK) * 256 + point(8 - x, 9 - y)];
      [EARLY[red], LATE[red], EARLY[black], LATE[black]] = [early, late, -early, -late];
    }
