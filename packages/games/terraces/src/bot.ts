// The Terraces bots. They are handed what their seat may see and nothing else: this file never touches the rules' state.
// easy and normal: the placement worth most now, out of those they notice. hard: notices them all, and also counts what
// each one opens for the other seats, whose tiles it can only guess at from the ones it has not seen, and for itself.
import type { BotDifficulty, Rng } from '@boardgamecommons/core';

export type Placement = { tile: string; x: number; y: number };
export type Seen = {
  width: number;
  /** Tile kinds by row, as numbers; -1 is empty. */
  cells: number[];
  hand: { tile: string; kind: number }[];
  /** Tiles held by each seat that plays before this one's next turn, in turn order. */
  rivals: number[];
  /** Tiles left in the bag. */
  bag: number;
  /** How many of each kind exist. */
  perKind: number[];
  /** Between equal squares some seats build in towards the middle and others out along the edge. */
  edgeFirst: boolean;
};

/** The chance that a bot misses any one placement. A missed one is not considered at all. */
const OVERLOOKS = { easy: 0.6, normal: 0.35, hard: 0 };
/** What a point the bot might score next turn is worth beside a point now: other seats play first and may take it. */
const LATER = 0.5;

/** What the best placement of each kind would score on `cells`, and what each empty square would score for each kind. */
function survey(cells: number[], w: number, kinds: number): { best: number[]; gain: Int8Array } {
  const n = cells.length;
  const bed = new Int8Array(n).fill(-1);
  const sizes: number[] = [];
  const stack: number[] = [];
  const around = (i: number): number[] => {
    const out: number[] = [];
    if (i % w) out.push(i - 1);
    if (i % w < w - 1) out.push(i + 1);
    if (i >= w) out.push(i - w);
    if (i + w < n) out.push(i + w);
    return out;
  };
  for (let i = 0; i < n; i++) {
    if (cells[i] < 0 || bed[i] >= 0) continue;
    let size = 0;
    stack.push(i);
    bed[i] = sizes.length;
    while (stack.length) {
      const at = stack.pop()!;
      size++;
      for (const j of around(at)) {
        if (cells[j] !== cells[i] || bed[j] >= 0) continue;
        bed[j] = sizes.length;
        stack.push(j);
      }
    }
    sizes.push(size);
  }
  const best = Array<number>(kinds).fill(0);
  const gain = new Int8Array(n * kinds);
  for (let i = 0; i < n; i++) {
    if (cells[i] >= 0) continue;
    const near = around(i).filter((j) => cells[j] >= 0);
    if (!near.length && sizes.length) continue;
    for (let k = 0; k < kinds; k++) {
      const beds = new Set(near.filter((j) => cells[j] === k).map((j) => bed[j]));
      let size = 1;
      for (const b of beds) size += sizes[b];
      gain[i * kinds + k] = size;
      if (size > best[k]) best[k] = size;
    }
  }
  return { best, gain };
}

/** The best score to expect from `count` tiles drawn blind out of `unseen`, given the best each kind can do. */
function expectBest(best: number[], unseen: number[], count: number, floor = 0): number {
  const total = unseen.reduce((a, b) => a + b, 0);
  if (count <= 0 || total <= 0) return floor;
  let sum = 0;
  for (let k = 0; k < unseen.length; k++) {
    if (!unseen[k]) continue;
    const rest = unseen.map((u, i) => (i === k ? u - 1 : u));
    sum += (unseen[k] / total) * expectBest(best, rest, count - 1, Math.max(floor, best[k]));
  }
  return sum;
}

/** One of `options`, the seat's legal placements, chosen from what the seat can see. */
export function choosePlacement<P extends Placement>(v: Seen, options: P[], rng: Rng, difficulty: BotDifficulty): P {
  const kinds = v.perKind.length;
  const kindOf = new Map(v.hand.map((h) => [h.tile, h.kind]));
  const { gain } = survey(v.cells, v.width, kinds);
  const unseen = [...v.perKind];
  for (const k of v.cells) if (k >= 0) unseen[k]--;
  for (const h of v.hand) unseen[h.kind]--;

  const worth = (p: P, at: number, kind: number): number => {
    const points = gain[at * kinds + kind];
    if (difficulty !== 'hard') return points;
    const cells = [...v.cells];
    cells[at] = kind;
    const { best } = survey(cells, v.width, kinds);
    const rival = v.rivals.reduce((sum, count) => sum + expectBest(best, unseen, count), 0) / Math.max(1, v.rivals.length);
    const kept = v.hand.filter((h) => h.tile !== p.tile).reduce((top, h) => Math.max(top, best[h.kind]), 0);
    return points - rival + LATER * expectBest(best, unseen, Math.min(1, v.bag), kept);
  };

  // Two tiles of one kind on one square are the same placement, so it is weighed, or overlooked, once.
  const weighed = new Map<number, number>();
  let [top, picks]: [number, P[]] = [-Infinity, []];
  for (const p of options) {
    const at = p.y * v.width + p.x;
    const kind = kindOf.get(p.tile)!;
    const key = at * kinds + kind;
    let value = weighed.get(key);
    if (value === undefined) weighed.set(key, (value = rng.next() < OVERLOOKS[difficulty] ? -Infinity : worth(p, at, kind)));
    if (value > top + 1e-9) [top, picks] = [value, [p]];
    else if (value > top - 1e-9) picks.push(p);
  }
  if (!picks.length) return options[rng.int(options.length)];
  const reach = (p: P) => Math.max(Math.abs(p.x - (v.width - 1) / 2), Math.abs(p.y - (v.cells.length / v.width - 1) / 2)) * (v.edgeFirst ? -1 : 1);
  const near = Math.min(...picks.map(reach));
  const liked = picks.filter((p) => reach(p) === near);
  return liked[rng.int(liked.length)];
}
