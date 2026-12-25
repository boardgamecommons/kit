// Measures how often each bot level beats the one below, over many games played on every core.
// Usage: node scripts/bot-levels.ts [hearts|hex|terraces|go|reversi|chess|xiangqi|shogi|spades|cribbage|euchre|dominoes|oh-hell|five-hundred|bridge|gin-rummy] [--games 1000] [--seats n] [--option pairs=true]…
// The two levels share each table: half the seats each, or one seat against the rest at an odd table. A shared win counts by share, and partners
// always play at the same level.
import { availableParallelism } from 'node:os';
import { join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { parseArgs } from 'node:util';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { createRng, resolveOptions, type BotDifficulty, type Game, type OptionValues } from '@boardgamecommons/core';

const root = resolve(import.meta.dirname, '..');
const STEPS: [BotDifficulty, BotDifficulty][] = [['normal', 'easy'], ['hard', 'normal']];
type Job = { name: string; seats: number; options?: OptionValues; high: BotDifficulty; low: BotDifficulty; from: number; to: number };
type Tally = { won: number; slowest: number };

/** The seats the higher level takes in game `i`, so that over a run each level sits everywhere. */
function highSeats(n: number, i: number, partners: boolean): number[] {
  if (partners) return [[0, 2], [1, 3]][i % 2];
  if (n === 4) return [[0, 2], [1, 3], [0, 1], [2, 3], [0, 3], [1, 2]][i % 6];
  return [i % n];
}

async function play({ name, seats: n, options, high, low, from, to }: Job): Promise<Tally> {
  const game = (await import(join(root, 'packages/games', name, 'src/index.ts'))).default as Game;
  const seats = Array.from({ length: n }, (_, i) => `s${i}`);
  // A game for pairs at one table size says {} at the others.
  const partners = Object.keys(game.teams?.(game.setup({ seats, rng: createRng('teams'), options })) ?? {}).length > 0;
  let [won, slowest] = [0, 0];
  for (let i = from; i < to; i++) {
    const strong = highSeats(n, i, partners).map((x) => seats[x]);
    const rng = createRng(`levels:${name}:${i}`);
    let state = game.setup({ seats, rng, options });
    for (let step = 0; !game.outcome(state); step++) {
      const seat = game.activeSeats(state)[0];
      const t = performance.now();
      const move = game.computeBotMove(state, seat, createRng(`levels:${name}:${i}:${step}`), strong.includes(seat) ? high : low);
      slowest = Math.max(slowest, performance.now() - t);
      const res = game.applyMove(state, seat, move, rng);
      if (!res.ok) throw new Error(`${name}, game ${i}: ${res.error}`);
      state = res.state;
    }
    const { winners } = game.outcome(state)!;
    won += winners.filter((x) => strong.includes(x)).length / winners.length;
  }
  return { won, slowest };
}

if (!isMainThread) {
  parentPort!.postMessage(await play(workerData as Job));
} else {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { games: { type: 'string', default: '1000' }, seats: { type: 'string' }, option: { type: 'string', multiple: true } } });
  const games = Number(values.games);
  const cores = availableParallelism();
  for (const name of positionals.length ? positionals : ['hearts', 'hex', 'terraces', 'go', 'reversi', 'chess', 'xiangqi', 'shogi', 'draughts', 'backgammon', 'spades', 'cribbage', 'euchre', 'five-hundred', 'crokinole', 'dominoes', 'oh-hell', 'bridge', 'gin-rummy']) {
    const seats = Number(values.seats ?? (['hearts', 'spades', 'euchre', 'oh-hell', 'five-hundred', 'bridge'].includes(name) ? 4 : 2));
    let options: OptionValues | undefined;
    if (values.option) {
      const given = Object.fromEntries(values.option.map((o) => o.split('=')).map(([id, v]) => [id, v === 'true' ? true : v === 'false' ? false : /^\d+$/.test(v) ? Number(v) : v]));
      const checked = resolveOptions(((await import(join(root, 'packages/games', name, 'src/index.ts'))).default as Game).options ?? [], given, seats);
      if (!checked.ok) throw new Error(checked.error);
      options = checked.values;
    }
    const fair = highSeats(seats, 0, false).length / seats;
    for (const [high, low] of STEPS) {
      const parts = await Promise.all(Array.from({ length: cores }, (_, w) => new Promise<Tally>((done, fail) => {
        const job: Job = { name, seats, options, high, low, from: Math.round((games * w) / cores), to: Math.round((games * (w + 1)) / cores) };
        new Worker(new URL(import.meta.url), { workerData: job }).once('message', done).once('error', fail);
      })));
      const share = parts.reduce((sum, p) => sum + p.won, 0) / games;
      const error = 1.96 * Math.sqrt((share * (1 - share)) / games);
      console.log(`${name}, ${seats} seats: ${high} beats ${low} in ${(share * 100).toFixed(1)}% of ${games} games, give or take ${(error * 100).toFixed(1)} (${(fair * 100).toFixed(0)}% if they were equal); slowest move ${Math.max(...parts.map((p) => p.slowest)).toFixed(0)} ms`);
    }
  }
}
