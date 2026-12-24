// Dominoes, and the line they make on the table. A tile is a string with its larger number first, such as `6-4` or `5-5`: a string, so that the
// Kit's leak check can look for one a player has not been shown.

/** A tile where it lies in the line, with the numbers that point left and right. */
export type Laid = { tile: string; left: number; right: number };
/** The line, from its left end to its right. `first` is the place of the tile that began it. */
export type Line = { tiles: Laid[]; first: number };
export type LineEnd = 'left' | 'right';

const id = (a: number, b: number) => `${Math.max(a, b)}-${Math.min(a, b)}`;
const numbers = (tile: string): [high: number, low: number] => {
  const at = tile.indexOf('-');
  return [Number(tile.slice(0, at)), Number(tile.slice(at + 1))];
};
const pips = (tiles: readonly string[]) => tiles.reduce((n, t) => n + numbers(t)[0] + numbers(t)[1], 0);
const isDouble = (tile: string) => numbers(tile)[0] === numbers(tile)[1];

export const dominoes = {
  id,
  /** Every tile up to the double `most`, from the blank: 28 for a double six set, 55 for a double nine. */
  set: (most: number): string[] => Array.from({ length: most + 1 }, (_, a) => Array.from({ length: a + 1 }, (_, b) => id(a, b))).flat(),
  /** The two numbers of a tile, the larger first. */
  numbers,
  isDouble,
  /** All the pips on some tiles. */
  pips,
  /** For `sort`: by the larger number, then the smaller. */
  compare: (x: string, y: string): number => numbers(x)[0] - numbers(y)[0] || numbers(x)[1] - numbers(y)[1],

  /** A line with nothing in it yet. */
  line: (): Line => ({ tiles: [], first: 0 }),
  /** The numbers at the left and right ends, or null before the first tile. */
  ends: (line: Line): { left: number; right: number } | null => (line.tiles.length ? { left: line.tiles[0].left, right: line.tiles.at(-1)!.right } : null),
  /** The ends a tile fits. Before the first tile that is neither: use `lead`. */
  fits: (line: Line, tile: string): LineEnd[] => {
    const at = dominoes.ends(line);
    return at ? (['left', 'right'] as const).filter((e) => numbers(tile).includes(at[e])) : [];
  },
  /** Puts down the first tile. */
  lead: (tile: string): Line => ({ tiles: [{ tile, left: numbers(tile)[0], right: numbers(tile)[1] }], first: 0 }),
  /** Joins a tile to one end, turned so that the numbers that touch are the same, or null where it does not fit. */
  join: (line: Line, tile: string, end: LineEnd): Line | null => {
    if (!dominoes.fits(line, tile).includes(end)) return null;
    const [high, low] = numbers(tile);
    const near = dominoes.ends(line)![end];
    const far = near === high ? low : high;
    return end === 'left' ? { tiles: [{ tile, left: far, right: near }, ...line.tiles], first: line.first + 1 } : { ...line, tiles: [...line.tiles, { tile, left: near, right: far }] };
  },
  /** What the open ends add up to, as games of fives count it: a double at an end counts both its halves, and a tile alone counts once. */
  open: ({ tiles }: Line): number => {
    if (tiles.length < 2) return pips(tiles.map((t) => t.tile));
    const [a, b] = [tiles[0], tiles.at(-1)!];
    return (isDouble(a.tile) ? 2 : 1) * a.left + (isDouble(b.tile) ? 2 : 1) * b.right;
  },
};
