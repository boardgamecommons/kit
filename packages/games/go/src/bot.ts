// The Go bots. Each looks at the position with a small tree search: playouts to the end of the game, steered at first by simple good shape and
// then by what the playouts found. How strong they are is measured in ../RULES.md.
import type { BotDifficulty, Rng } from '@boardgamecommons/core';
import { area, neighbours, openPoints, type Cells, type Position, type Side } from './board.ts';
import { Fast } from './playout.ts';

export type Asked = {
  position: Position;
  side: Side;
  history: number[];
  komi: number;
  phase: string;
  /** The other player has just passed. */
  passed: boolean;
  playedOn: boolean;
  dead: number[];
  marked: number[];
  ply: number;
};
export type Choice = number | { kind: 'pass' } | { kind: 'agree' } | { kind: 'resume' } | { kind: 'mark'; at: number };

/** Stones placed in playouts for one move, so a bot looks further as the board fills. Hard uses about two thirds of the sandbox's second. */
const STONES: Record<BotDifficulty, number> = { easy: 1000, normal: 3200, hard: 11000 };
/** The chance that the easy bot plays a reasonable move without looking any further. */
const HASTY = 0.25;
/** How many of a position's likeliest moves the search considers. */
const WIDTH: Record<number, number> = { 9: 40, 13: 14, 19: 14 };
/** A point this one-sided at the end of the playouts is settled. */
const SETTLED = 0.8;

type Node = { move: number; visits: number; wins: number; early: number; earlyWins: number; next: Node[] | null };

/** How promising each legal move looks before any playout, best first. */
function candidates(b: Fast, side: number, last: number, width: number, only?: ReadonlySet<number>): Node[] {
  const { n, w, col } = b;
  const out: { p: number; worth: number }[] = [];
  const edge = n < 13 ? 3 : 4;
  for (let k = 0; k < b.empties; k++) {
    const p = b.empty[k];
    if (only ? !only.has(p) : !b.legal(p, side)) continue;
    if (b.eye(p, side)) continue;
    let worth = 0;
    let own = 0;
    let foe = 0;
    let saves = 0;
    for (const q of [p - 1, p + 1, p - w, p + w]) {
      const c = col[q];
      if (c === 0 || c === 3) continue;
      const h = b.head[q];
      if (c === side) {
        own++;
        if (b.atari(h)) saves = Math.max(saves, b.size[h]);
      } else {
        foe++;
        if (b.atari(h)) worth += 6 + 2 * b.size[h];
        else if (b.libs[h] <= 4 && twoLiberties(b, h)) worth += 1.5 + Math.min(3, b.size[h] * 0.4);
      }
    }
    if (b.selfAtari(p, side)) worth -= 8;
    else {
      if (saves) worth += 5 + 2 * saves;
      if (b.shaped(p)) worth += 2.5;
    }
    const [x, y] = [p % w, (p / w) | 0];
    if (last) {
      const far = Math.abs(x - (last % w)) + Math.abs(y - ((last / w) | 0));
      if (far <= 4) worth += 2.4 - far * 0.45;
    }
    if (!own && !foe) {
      // Open ground: the third and fourth lines first, the first line last, and room to breathe.
      const line = Math.min(x, y, n + 1 - x, n + 1 - y);
      const across = Math.min(Math.max(x, n + 1 - x), Math.max(y, n + 1 - y));
      worth += line === edge || line === edge - 1 ? 1.6 : line > edge ? 0.7 : line === 2 && n < 13 ? 0 : -2;
      const room = reach(b, p, n < 13 ? 2 : 4);
      worth += room * (n < 13 ? 0.35 : 0.75);
      if (room >= (n < 13 ? 2 : 3) && across >= n + 1 - edge) worth += 1;
    }
    out.push({ p, worth });
  }
  out.sort((a, c) => c.worth - a.worth || a.p - c.p);
  return out.slice(0, width).map(({ p, worth }) => {
    // The first look counts as a handful of playouts, which real ones soon outweigh.
    const odds = 1 / (1 + Math.exp(-(worth - 3) * 0.35));
    return { move: p, visits: 0, wins: 0, early: 10, earlyWins: 10 * odds, next: null };
  });
}

/** Whether a chain that is not in atari has exactly two liberties. */
function twoLiberties(b: Fast, h: number): boolean {
  const { col, nxt, w } = b;
  let [one, two] = [0, 0];
  let s = h;
  do {
    for (let k = 0; k < 4; k++) {
      const e = k === 0 ? s - 1 : k === 1 ? s + 1 : k === 2 ? s - w : s + w;
      if (col[e] !== 0 || e === one || e === two) continue;
      if (!one) one = e;
      else if (!two) two = e;
      else return false;
    }
    s = nxt[s];
  } while (s !== h);
  return true;
}

/** How many steps there are to the nearest stone, up to `most`. */
function reach(b: Fast, p: number, most: number): number {
  const { n, w, col } = b;
  const [x, y] = [p % w, (p / w) | 0];
  for (let d = 1; d <= most; d++)
    for (let dx = -d; dx <= d; dx++) {
      const dy = d - Math.abs(dx);
      const across = x + dx;
      if (across < 1 || across > n) continue;
      if (y + dy <= n && col[(y + dy) * w + across]) return d - 1;
      if (y - dy >= 1 && col[(y - dy) * w + across]) return d - 1;
    }
  return most;
}

const shares = (b: Fast, own: Int32Array, count: number) => Float32Array.from({ length: b.n * b.n }, (_, i) => own[b.point(i)] / count);

/** Plays `count` games on from a position. Returns, for each point, how one-sided it ended: 1 is always Black's, -1 always White's. */
export function forecast(cells: Cells, n: number, side: Side, count: number, rng: Rng): Float32Array {
  const root = new Fast(cells, n);
  const b = new Fast(new Int8Array(n * n), n);
  const first = new Int8Array(b.col.length);
  const own = new Int32Array(b.col.length);
  b.reseed(rng);
  for (let k = 0; k < count; k++) {
    b.copy(root);
    b.finish(k % 2 ? 3 - side : side, 0, first, own);
  }
  return shares(root, own, count);
}

/** The stones that rarely last to the end of a playout, a whole chain at a time. */
export function deadStones(p: Position, own: Float32Array): number[] {
  const dead: number[] = [];
  for (const c of p.chains) {
    let kept = 0;
    for (const i of c.stones) kept += (c.side === 1 ? own[i] : -own[i]) / c.stones.length;
    if (kept < -0.3) dead.push(...c.stones);
  }
  return dead.sort((a, b) => a - b);
}

/** How far ahead `side` is once the dead are lifted off. */
function lead(p: Position, dead: readonly number[], komi: number, side: Side): number {
  let black = -komi;
  for (const o of area(p.cells, p.n, dead)) black += o === 1 ? 1 : o === 2 ? -1 : 0;
  return side === 1 ? black : -black;
}

/** Both sides pass, and now they say which stones are dead. The bot marks what it thinks dead, once each, then agrees. When the other player
 * sees it differently and it decides who wins, the bot plays on. */
function settle(a: Asked, rng: Rng): Choice {
  const { position: p } = a;
  const mine = deadStones(p, forecast(p.cells, p.n, 1, p.n > 13 ? 40 : 100, rng));
  const [say, said] = [new Set(mine), new Set(a.dead)];
  let differ = false;
  for (const c of p.chains) {
    const at = c.stones[0];
    if (say.has(at) === said.has(at)) continue;
    if (say.has(at) && !a.marked.includes(at)) return { kind: 'mark', at };
    differ = true;
  }
  if (differ && lead(p, mine, a.komi, a.side) > 0 && lead(p, a.dead, a.komi, a.side) < 0) return { kind: 'resume' };
  return { kind: 'agree' };
}

export function chooseMove(a: Asked, rng: Rng, difficulty: BotDifficulty): Choice {
  const { position: p, side } = a;
  const n = p.n;
  if (a.phase === 'count') return settle(a, rng);
  const open = openPoints(p, side, new Set(a.history));
  if (!open.length) return { kind: 'pass' };

  const root = new Fast(p.cells, n);
  const b = new Fast(new Int8Array(n * n), n);
  b.reseed(rng);
  const size = n < 13 ? 9 : n < 19 ? 13 : 19;
  const playouts = Math.ceil(STONES[difficulty] / (root.empties * 1.25 + 20));
  const nodes = candidates(root, side, 0, WIDTH[size], new Set(open.map((i) => root.point(i))));
  const tally = new Int32Array(root.col.length);
  const first = new Int8Array(root.col.length);

  const hasty = difficulty === 'easy' && rng.next() < HASTY;
  const path: Node[] = [];
  const moves: number[] = [];
  for (let k = 0; k < playouts; k++) {
    b.copy(root);
    first.fill(0);
    path.length = moves.length = 0;
    let turn: number = side;
    let last = 0;
    let level: Node[] | null = nodes;
    while (level && level.length) {
      let best: Node = level[0];
      let top = -1;
      for (const c of level) {
        // How a move did when it came first, and early on also how it did whenever it was played at all.
        const trust = c.early / (c.early + c.visits + (c.early * c.visits) / 300);
        const value = (1 - trust) * (c.visits ? c.wins / c.visits : 0) + trust * (c.earlyWins / c.early);
        if (value > top) (top = value), (best = c);
      }
      if (!b.legal(best.move, turn)) {
        best.early += 1000;
        continue;
      }
      b.play(best.move, turn);
      if (!first[best.move]) first[best.move] = turn;
      path.push(best);
      moves.push(turn);
      last = best.move;
      turn = 3 - turn;
      if (!best.next) {
        if (best.visits >= 3) best.next = candidates(b, turn, last, WIDTH[size] >> 1);
        break;
      }
      level = best.next;
    }
    const ahead = b.finish(turn, last, first, tally) - a.komi;
    // Winning is what counts. A little for the margin keeps a bot that is far ahead, or behind, from drifting.
    const share = ahead / (n * n);
    const won = (ahead > 0 ? 0.95 : 0) + 0.05 * (0.5 + Math.max(-0.5, Math.min(0.5, share)));
    let among: Node[] = nodes;
    for (let d = 0; d < path.length; d++) {
      const mover = moves[d];
      const got = mover === 1 ? won : 1 - won;
      for (const c of among) if (first[c.move] === mover) c.early++, (c.earlyWins += got);
      path[d].visits++;
      path[d].wins += got;
      among = path[d].next ?? [];
    }
  }

  const own = shares(root, tally, playouts);
  const dead = deadStones(p, own);
  const later = a.ply > n * 2;
  const captive = a.playedOn && later ? capture(root, dead.filter((i) => p.cells[i] !== side), side, new Set(open)) : 0;
  if (captive) return root.index(captive);
  if (a.passed && lead(p, a.playedOn ? [] : dead, a.komi, side) > 0) return { kind: 'pass' };

  const next = neighbours(n);
  /** Nothing is left to decide on a point when it and everything beside it belong to one side already. */
  const settled = (i: number) => {
    const to = Math.sign(own[i]);
    for (const j of [i, next[i * 4], next[i * 4 + 1], next[i * 4 + 2], next[i * 4 + 3]]) if (j >= 0 && own[j] * to < SETTLED) return false;
    return true;
  };
  const ranked = [...nodes].sort((x, y) => y.visits - x.visits || y.earlyWins / y.early - x.earlyWins / x.early);
  const useful = later ? ranked.filter((c) => !settled(root.index(c.move))) : ranked;
  if (!useful.length) return { kind: 'pass' };
  return root.index((hasty ? useful[rng.int(Math.min(8, useful.length))] : useful[0]).move);
}

/** After playing on, dead stones count as alive unless they are taken: a point that takes one, or brings that nearer. */
function capture(b: Fast, dead: number[], side: Side, open: ReadonlySet<number>): number {
  const { w, col, head, nxt } = b;
  let [best, fewest] = [0, Infinity];
  const seen = new Set<number>();
  for (const i of dead) {
    const h = head[b.point(i)];
    if (seen.has(h)) continue;
    seen.add(h);
    const liberties = new Set<number>();
    let s = h;
    do {
      for (const q of [s - 1, s + 1, s - w, s + w]) if (col[q] === 0) liberties.add(q);
      s = nxt[s];
    } while (s !== h);
    for (const q of liberties) if (liberties.size < fewest && open.has(b.index(q)) && (liberties.size === 1 || !b.selfAtari(q, side))) [best, fewest] = [q, liberties.size];
  }
  return best;
}
