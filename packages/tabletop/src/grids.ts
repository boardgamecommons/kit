// Square grid, hex grid and graph map: plain-JSON boards and pure functions over them.
import type { Json } from '@boardgamecommons/core';

export type Pos = [number, number];

const key = (p: Pos) => `${p[0]},${p[1]}`;

function jsonEqual(a: Json, b: Json): boolean {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!jsonEqual(a[i], b[i])) return false;
    return true;
  }
  if (Array.isArray(b)) return false;
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  for (const k of keys) if (!Object.hasOwn(b, k) || !jsonEqual(a[k], b[k])) return false;
  return true;
}

/** Flood fill over `next`, from every start; returns each connected set of cells that share a value. */
function groupsOf(cells: Pos[], valueAt: (p: Pos) => Json, next: (p: Pos) => Pos[]): { value: Json; cells: Pos[] }[] {
  const seen = new Set<string>();
  const out: { value: Json; cells: Pos[] }[] = [];
  for (const start of cells) {
    if (seen.has(key(start))) continue;
    const value = valueAt(start);
    const group: Pos[] = [];
    const stack = [start];
    seen.add(key(start));
    while (stack.length) {
      const p = stack.pop()!;
      group.push(p);
      for (const n of next(p)) {
        if (seen.has(key(n)) || !jsonEqual(valueAt(n), value)) continue;
        seen.add(key(n));
        stack.push(n);
      }
    }
    out.push({ value, cells: group });
  }
  return out;
}

/** Cells are row-major: index y * w + x. */
export type SquareGrid = { w: number; h: number; cells: Json[] };

export const squareGrid = {
  create: (w: number, h: number, fill: Json = null): SquareGrid => ({ w, h, cells: Array<Json>(w * h).fill(fill) }),
  inBounds: (g: SquareGrid, x: number, y: number): boolean => Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x < g.w && y < g.h,
  get: (g: SquareGrid, x: number, y: number): Json => g.cells[y * g.w + x],
  set: (g: SquareGrid, x: number, y: number, v: Json): SquareGrid => {
    const cells = [...g.cells];
    cells[y * g.w + x] = v;
    return { ...g, cells };
  },
  /** In-bounds orthogonal neighbours; pass `diagonal` to include the corners. */
  neighbours: (g: SquareGrid, x: number, y: number, diagonal = false): Pos[] => {
    const out: Pos[] = [];
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++) {
        if ((dx === 0 && dy === 0) || (!diagonal && dx !== 0 && dy !== 0)) continue;
        if (squareGrid.inBounds(g, x + dx, y + dy)) out.push([x + dx, y + dy]);
      }
    return out;
  },
  /** Connected orthogonal groups of equal cells. Cells equal to `skip` (empty by default) form no group. */
  groups: (g: SquareGrid, skip: Json = null): { value: Json; cells: Pos[] }[] => {
    const all: Pos[] = [];
    for (let y = 0; y < g.h; y++) for (let x = 0; x < g.w; x++) if (!jsonEqual(squareGrid.get(g, x, y), skip)) all.push([x, y]);
    return groupsOf(all, ([x, y]) => squareGrid.get(g, x, y), ([x, y]) => squareGrid.neighbours(g, x, y));
  },
};

/** An n×n rhombus in axial coordinates [q, r], both 0..n-1; cells are row-major: index r * n + q. */
export type HexGrid = { n: number; cells: Json[] };
export type HexEdge = 'top' | 'bottom' | 'left' | 'right';

const HEX_STEPS: Pos[] = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, -1], [-1, 1]];

export const hexGrid = {
  create: (n: number, fill: Json = null): HexGrid => ({ n, cells: Array<Json>(n * n).fill(fill) }),
  inBounds: (g: HexGrid, q: number, r: number): boolean => Number.isInteger(q) && Number.isInteger(r) && q >= 0 && r >= 0 && q < g.n && r < g.n,
  get: (g: HexGrid, q: number, r: number): Json => g.cells[r * g.n + q],
  set: (g: HexGrid, q: number, r: number, v: Json): HexGrid => {
    const cells = [...g.cells];
    cells[r * g.n + q] = v;
    return { ...g, cells };
  },
  neighbours: (g: HexGrid, q: number, r: number): Pos[] =>
    HEX_STEPS.map(([dq, dr]): Pos => [q + dq, r + dr]).filter(([a, b]) => hexGrid.inBounds(g, a, b)),
  /** Whether cells owned by `owner` (equal to the cell value) join board edge `a` to edge `b`: top is r = 0, bottom r = n-1, left q = 0, right q = n-1. */
  connected: (g: HexGrid, owner: Json, a: HexEdge, b: HexEdge): boolean => {
    const n = g.n;
    if (n <= 0) return false;
    const cells = g.cells;
    const seen = new Uint8Array(n * n);
    const stack = new Int32Array(n * n);
    let top = 0;
    const last = n - 1;
    const push = (idx: number) => {
      if (!seen[idx] && jsonEqual(cells[idx], owner)) {
        seen[idx] = 1;
        stack[top++] = idx;
      }
    };
    if (a === 'top') for (let q = 0; q < n; q++) push(q);
    else if (a === 'bottom') for (let q = 0; q < n; q++) push(last * n + q);
    else if (a === 'left') for (let r = 0; r < n; r++) push(r * n);
    else for (let r = 0; r < n; r++) push(r * n + last);

    while (top > 0) {
      const idx = stack[--top];
      const q = idx % n;
      const r = (idx - q) / n;
      if (b === 'top' ? r === 0 : b === 'bottom' ? r === last : b === 'left' ? q === 0 : q === last) return true;
      if (q + 1 < n) push(idx + 1);
      if (q > 0) push(idx - 1);
      if (r + 1 < n) {
        push(idx + n);
        if (q > 0) push(idx + n - 1);
      }
      if (r > 0) {
        push(idx - n);
        if (q + 1 < n) push(idx - n + 1);
      }
    }
    return false;
  },
};

/** Undirected graph of named nodes. */
export type GraphMap = { nodes: string[]; edges: [string, string][] };

export const graphMap = {
  create: (nodes: readonly string[], edges: readonly (readonly [string, string])[]): GraphMap => ({
    nodes: [...nodes],
    edges: edges.map(([a, b]): [string, string] => [a, b]),
  }),
  neighbours: (g: GraphMap, node: string): string[] =>
    g.edges.flatMap(([a, b]) => (a === node ? [b] : b === node ? [a] : [])),
  /** Fewest-edges path including both ends, or null when none exists. */
  shortestPath: (g: GraphMap, from: string, to: string): string[] | null => {
    const prev = new Map<string, string | null>([[from, null]]);
    const queue = [from];
    for (let i = 0; i < queue.length; i++) {
      const node = queue[i];
      if (node === to) break;
      for (const n of graphMap.neighbours(g, node)) {
        if (prev.has(n)) continue;
        prev.set(n, node);
        queue.push(n);
      }
    }
    if (!prev.has(to)) return null;
    const path: string[] = [];
    for (let at: string | null = to; at !== null; at = prev.get(at) ?? null) path.unshift(at);
    return path;
  },
};
