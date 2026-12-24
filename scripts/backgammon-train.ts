// Teaches the Backgammon bots' network by letting it play itself, on every core at once, and writes packages/games/backgammon/src/weights.ts.
// Not part of the checks: the weights are kept in the repo, and only a change to the network needs this again.
// Usage: node scripts/backgammon-train.ts [--minutes 20] [--from weights.f32] [--save weights.f32]
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { createRng } from '@boardgamecommons/core';
import { BAR, numbers, OFF, read, START, turned, turns, won, worth, type Position } from '../packages/games/backgammon/src/board.ts';
import { bend, chances, changed, equity, HIDDEN, INPUTS, SIZE, sums, type Chances } from '../packages/games/backgammon/src/net.ts';
import { pack } from '../packages/games/backgammon/src/pack.ts';

type Job = { shared: SharedArrayBuffer; until: number; from: number; seed: string };

/** The inputs a position switches on, as net.ts feeds them. */
function active(p: Position): [number, number][] {
  const out: [number, number][] = [];
  for (const side of [0, 1]) {
    const at = side * (INPUTS / 2);
    let far = 0;
    for (let i = 0; i <= BAR; i++) {
      const n = p[side * 26 + i];
      if (!n) continue;
      far += (n * i) / 100;
      if (i === OFF) out.push([at + 97, n / 15]);
      else if (i === BAR) out.push([at + 96, n / 2]);
      else {
        const first = at + (i - 1) * 4;
        out.push([first, 1]);
        if (n > 1) out.push([first + 1, 1]);
        if (n > 2) out.push([first + 2, 1]);
        if (n > 3) out.push([first + 3, (n - 3) / 2]);
      }
    }
    if (far) out.push([at + 98, far]);
  }
  return out;
}

const BIAS = INPUTS * HIDDEN;
const OUT = BIAS + HIDDEN;
const flip = ([win, gammon, lost]: Chances): Chances => [1 - win, lost, gammon];

/** Moves the network's answer for `p` towards `target`. */
function learn(w: Float32Array, p: Position, target: Chances, rate: number): void {
  const h = sums(w, p);
  const said = chances(w, h);
  const back = new Float64Array(HIDDEN);
  for (let o = 0; o < 3; o++) {
    const miss = target[o] - said[o];
    const at = OUT + o * (HIDDEN + 1);
    for (let k = 0; k < HIDDEN; k++) {
      back[k] += miss * w[at + k];
      w[at + k] += rate * miss * bend(h[k]);
    }
    w[at + HIDDEN] += rate * miss;
  }
  for (let k = 0; k < HIDDEN; k++) back[k] *= rate / (1 + Math.abs(h[k])) ** 2;
  for (const [input, value] of active(p)) for (let k = 0; k < HIDDEN; k++) w[input * HIDDEN + k] += back[k] * value;
  for (let k = 0; k < HIDDEN; k++) w[BIAS + k] += back[k];
}

if (!isMainThread) {
  const { shared, until, from, seed } = workerData as Job;
  const w = new Float32Array(shared);
  const rng = createRng(seed);
  const side = Array<number>(26).fill(0);
  for (const [point, n] of START) side[point] = n;
  let games = 0;
  while (Date.now() < until) {
    const done = (Date.now() - from) / (until - from);
    // Large steps at first, and small ones to settle.
    const rate = 0.03 * 0.02 ** done;
    let p = read(side, side);
    const seen: Position[] = [];
    let end: Chances | null = null;
    for (let first = true; !end; first = false) {
      let roll = [rng.int(6) + 1, rng.int(6) + 1];
      while (first && roll[0] === roll[1]) roll = [rng.int(6) + 1, rng.int(6) + 1];
      const ways = turns(p, numbers(roll));
      if (ways.length) {
        const h = sums(w, p);
        let [best, top] = [ways[0].after, -Infinity];
        for (const { after } of ways) {
          const value = won(after) ? 9 : equity(chances(w, changed(w, h, p, after)));
          if (value > top) [best, top] = [after, value];
        }
        p = best;
      }
      if (won(p)) end = [1, worth(p) > 1 ? 1 : 0, 0];
      else seen.push(p);
      p = turned(p);
    }
    // Back from the end, so that what was learnt there is already known a move earlier.
    let after = flip(end);
    for (let i = seen.length - 1; i >= 0; i--) {
      learn(w, seen[i], after, rate);
      const now = chances(w, sums(w, seen[i]));
      after = flip([0, 1, 2].map((o) => 0.6 * after[o] + 0.4 * now[o]) as Chances);
    }
    games++;
  }
  parentPort!.postMessage(games);
} else {
  const { values: o } = parseArgs({ options: { minutes: { type: 'string', default: '20' }, from: { type: 'string' }, save: { type: 'string' } } });
  const shared = new SharedArrayBuffer(SIZE * 4);
  const w = new Float32Array(shared);
  const rng = createRng('backgammon-net');
  for (let i = 0; i < SIZE; i++) w[i] = (rng.next() - 0.5) * 0.2;
  if (o.from && existsSync(o.from)) w.set(new Float32Array(new Uint8Array(readFileSync(o.from)).buffer));
  const from = Date.now();
  const until = from + Number(o.minutes) * 60_000;
  const games = await Promise.all(Array.from({ length: availableParallelism() }, (_, i) => new Promise<number>((done, fail) => {
    new Worker(new URL(import.meta.url), { workerData: { shared, until, from, seed: `train:${from}:${i}` } satisfies Job }).once('message', done).once('error', fail);
  })));
  if (o.save) writeFileSync(o.save, new Uint8Array(shared));
  const lines = pack(w).match(/.{1,130}/g)!.map((l) => `  '${l}',`);
  writeFileSync(join(import.meta.dirname, '../packages/games/backgammon/src/weights.ts'), `// Written by scripts/backgammon-train.ts. Don't edit.\nexport const WEIGHTS = [\n${lines.join('\n')}\n].join('');\n`);
  console.log(`${games.reduce((a, b) => a + b, 0)} games`);
}
