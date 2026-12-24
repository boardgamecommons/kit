// Radius-based hex board with canonical hex, vertex and edge topology, plus longest-path search.
// Pure JSON and pure functions, using exact integer sub-grid coordinates for vertices so corners never drift.

export type HexCoord = { id: string; q: number; r: number };

/** A corner shared by up to three hexes. `x` and `y` are exact integer sub-grid coordinates matching `hexPoint`. */
export type HexVertex = {
  id: string;
  x: number;
  y: number;
  hexes: string[];
  edges: string[];
  neighbours: string[];
};

/** A border shared by one (coastal) or two (inland) hexes, connecting vertex `a` and vertex `b`. */
export type HexEdge = {
  id: string;
  a: string;
  b: string;
  hexes: string[];
};

export type HexMap = {
  radius: number;
  hexes: HexCoord[];
  vertices: Record<string, HexVertex>;
  edges: Record<string, HexEdge>;
  hexVertices: Record<string, string[]>;
  hexEdges: Record<string, string[]>;
};

// Clockwise from top for a pointy-top hex in integer sub-grid units (cx = 2q + r, cy = 3r).
const CORNER_OFFSETS: readonly [number, number][] = [
  [0, -2],
  [1, -1],
  [1, 1],
  [0, 2],
  [-1, 1],
  [-1, -1],
];

const hexId = (q: number, r: number) => `h:${q},${r}`;
const vertexId = (x: number, y: number) => `v:${x},${y}`;
const edgeId = (a: string, b: string) => (a < b ? `e:${a}|${b}` : `e:${b}|${a}`);

export const hexMap = {
  /** Creates a hexagonal board of the given radius (0 -> 1 hex, 1 -> 7 hexes, 2 -> 19 hexes). */
  create(radius: number): HexMap {
    if (!Number.isInteger(radius) || radius < 0) throw new Error(`hexMap radius must be a non-negative integer, not ${radius}`);
    const hexes: HexCoord[] = [];
    for (let r = -radius; r <= radius; r++) {
      const qMin = Math.max(-radius, -radius - r);
      const qMax = Math.min(radius, radius - r);
      for (let q = qMin; q <= qMax; q++) hexes.push({ id: hexId(q, r), q, r });
    }

    const vertices: Record<string, HexVertex> = {};
    const edges: Record<string, HexEdge> = {};
    const hexVertices: Record<string, string[]> = {};
    const hexEdges: Record<string, string[]> = {};

    for (const h of hexes) {
      const cx = 2 * h.q + h.r;
      const cy = 3 * h.r;
      const vIds: string[] = [];
      for (const [dx, dy] of CORNER_OFFSETS) {
        const vx = cx + dx;
        const vy = cy + dy;
        const vid = vertexId(vx, vy);
        vIds.push(vid);
        if (!vertices[vid]) vertices[vid] = { id: vid, x: vx, y: vy, hexes: [], edges: [], neighbours: [] };
        if (!vertices[vid].hexes.includes(h.id)) vertices[vid].hexes.push(h.id);
      }
      hexVertices[h.id] = vIds;

      const eIds: string[] = [];
      for (let i = 0; i < 6; i++) {
        const va = vIds[i];
        const vb = vIds[(i + 1) % 6];
        const eid = edgeId(va, vb);
        eIds.push(eid);
        if (!edges[eid]) {
          const [a, b] = va < vb ? [va, vb] : [vb, va];
          edges[eid] = { id: eid, a, b, hexes: [] };
          vertices[a].edges.push(eid);
          vertices[b].edges.push(eid);
          vertices[a].neighbours.push(b);
          vertices[b].neighbours.push(a);
        }
        if (!edges[eid].hexes.includes(h.id)) edges[eid].hexes.push(h.id);
      }
      hexEdges[h.id] = eIds;
    }

    for (const v of Object.values(vertices)) {
      v.hexes.sort();
      v.edges.sort();
      v.neighbours.sort();
    }
    for (const e of Object.values(edges)) e.hexes.sort();

    return { radius, hexes, vertices, edges, hexVertices, hexEdges };
  },

  hexIds: (m: HexMap): string[] => m.hexes.map((h) => h.id),
  vertexIds: (m: HexMap): string[] => Object.keys(m.vertices).sort(),
  edgeIds: (m: HexMap): string[] => Object.keys(m.edges).sort(),

  /** Outer edges in clockwise order, starting on the first boundary hex. */
  coastalEdges(m: HexMap): string[] {
    const outgoing = new Map<string, string>();
    for (const { id } of m.hexes) {
      m.hexEdges[id].forEach((edge, i) => {
        if (m.edges[edge].hexes.length === 1) outgoing.set(m.hexVertices[id][i], edge);
      });
    }
    const coast: string[] = [];
    let vertex = outgoing.keys().next().value;
    while (vertex !== undefined && outgoing.has(vertex)) {
      const edge = outgoing.get(vertex)!;
      outgoing.delete(vertex);
      coast.push(edge);
      const { a, b } = m.edges[edge];
      vertex = vertex === a ? b : a;
    }
    return coast;
  },

  /**
   * Length of the longest simple path (no repeated edges) through `ownedEdges`.
   * Paths may start or end at a vertex in `blockedVertices`, but cannot pass through one.
   */
  longestPath(m: HexMap, ownedEdges: readonly string[], blockedVertices: readonly string[] = []): number {
    if (ownedEdges.length === 0) return 0;
    const owned = new Set(ownedEdges);
    const blocked = new Set(blockedVertices);
    const adj = new Map<string, { edge: string; to: string }[]>();

    for (const eid of owned) {
      const e = m.edges[eid];
      if (!e) continue;
      if (!adj.has(e.a)) adj.set(e.a, []);
      if (!adj.has(e.b)) adj.set(e.b, []);
      adj.get(e.a)!.push({ edge: eid, to: e.b });
      adj.get(e.b)!.push({ edge: eid, to: e.a });
    }

    const used = new Set<string>();
    let best = 0;

    const dfs = (vertex: string, depth: number) => {
      if (depth > best) best = depth;
      if (depth > 0 && blocked.has(vertex)) return;
      const steps = adj.get(vertex);
      if (!steps) return;
      for (const step of steps) {
        if (used.has(step.edge)) continue;
        used.add(step.edge);
        dfs(step.to, depth + 1);
        used.delete(step.edge);
      }
    };

    for (const start of adj.keys()) dfs(start, 0);
    return best;
  },
};
