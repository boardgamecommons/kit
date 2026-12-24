// Sparse 2D tile-laying board with 90-degree rotations, edge matching, frontier search and majority scoring.
// Pure JSON and pure functions.

/** Clockwise 90-degree quarter-turns: 0 = 0°, 1 = 90°, 2 = 180°, 3 = 270°. */
export type Rotation = 0 | 1 | 2 | 3;

/** Edge labels in clockwise order: [North, East, South, West]. */
export type TileEdges = [string, string, string, string];

export type PlacedTile = {
  x: number;
  y: number;
  tileId: string;
  rot: Rotation;
  edges: TileEdges;
};

export type TileMap = {
  tiles: Record<string, PlacedTile>;
};

export type TileBounds = { minX: number; maxX: number; minY: number; maxY: number };

const DIRS: readonly { dx: number; dy: number; side: number; opp: number }[] = [
  { dx: 0, dy: -1, side: 0, opp: 2 }, // North -> neighbour's South
  { dx: 1, dy: 0, side: 1, opp: 3 },  // East  -> neighbour's West
  { dx: 0, dy: 1, side: 2, opp: 0 },  // South -> neighbour's North
  { dx: -1, dy: 0, side: 3, opp: 1 }, // West  -> neighbour's East
];

const key = (x: number, y: number) => `${x},${y}`;

export const tileMap = {
  create: (): TileMap => ({ tiles: {} }),
  key,
  get: (m: TileMap, x: number, y: number): PlacedTile | undefined => m.tiles[key(x, y)],

  /** Rotates [N, E, S, W] clockwise by `rot` quarter-turns. */
  rotateEdges: (edges: TileEdges, rot: Rotation): TileEdges => {
    const r = ((rot % 4) + 4) % 4;
    return [edges[(4 - r) % 4], edges[(5 - r) % 4], edges[(6 - r) % 4], edges[(7 - r) % 4]];
  },

  canPlace: (m: TileMap, x: number, y: number, edges: TileEdges, rot: Rotation): boolean => {
    if (!Number.isInteger(x) || !Number.isInteger(y)) return false;
    if (m.tiles[key(x, y)]) return false;
    const rotated = tileMap.rotateEdges(edges, rot);
    const empty = Object.keys(m.tiles).length === 0;
    let touching = false;
    for (const d of DIRS) {
      const nb = m.tiles[key(x + d.dx, y + d.dy)];
      if (!nb) continue;
      touching = true;
      if (nb.edges[d.opp] !== rotated[d.side]) return false;
    }
    return empty ? x === 0 && y === 0 : touching;
  },

  place: (m: TileMap, x: number, y: number, tileId: string, edges: TileEdges, rot: Rotation): TileMap => {
    if (!tileMap.canPlace(m, x, y, edges, rot)) throw new Error(`illegal tile placement at ${x},${y} rot ${rot}`);
    const rotated = tileMap.rotateEdges(edges, rot);
    return { tiles: { ...m.tiles, [key(x, y)]: { x, y, tileId, rot, edges: rotated } } };
  },

  /** Empty coordinates orthogonally adjacent to at least one placed tile (or [[0, 0]] when empty). */
  frontier: (m: TileMap): [number, number][] => {
    const placed = Object.values(m.tiles);
    if (placed.length === 0) return [[0, 0]];
    const seen = new Set<string>();
    const out: [number, number][] = [];
    for (const t of placed) {
      for (const d of DIRS) {
        const nx = t.x + d.dx;
        const ny = t.y + d.dy;
        const k = key(nx, ny);
        if (m.tiles[k] || seen.has(k)) continue;
        seen.add(k);
        out.push([nx, ny]);
      }
    }
    out.sort((a, b) => a[1] - b[1] || a[0] - b[0]);
    return out;
  },

  /** All legal (x, y, rot) placements for a tile with the given unrotated edges. */
  legalPlacements: (m: TileMap, edges: TileEdges): { x: number; y: number; rot: Rotation }[] => {
    const out: { x: number; y: number; rot: Rotation }[] = [];
    for (const [x, y] of tileMap.frontier(m)) {
      for (const rot of [0, 1, 2, 3] as const) {
        if (tileMap.canPlace(m, x, y, edges, rot)) out.push({ x, y, rot });
      }
    }
    return out;
  },

  bounds: (m: TileMap): TileBounds => {
    const placed = Object.values(m.tiles);
    if (placed.length === 0) return { minX: 0, maxX: 0, minY: 0, maxY: 0 };
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const t of placed) {
      if (t.x < minX) minX = t.x;
      if (t.x > maxX) maxX = t.x;
      if (t.y < minY) minY = t.y;
      if (t.y > maxY) maxY = t.y;
    }
    return { minX, maxX, minY, maxY };
  },

  /** All keys tied for the strictly positive maximum count, sorted. */
  majority: (counts: Record<string, number>): string[] => {
    let best = 0;
    for (const n of Object.values(counts)) if (n > best) best = n;
    if (best <= 0) return [];
    return Object.entries(counts)
      .filter(([, n]) => n === best)
      .map(([k]) => k)
      .sort();
  },
};
