// Measures the Go bots against GNU Go 3.8, a free engine whose strength is well known, so ../packages/games/go/RULES.md can say how strong
// they are. GNU Go also says which stones are dead at the end. Not part of the checks: it needs `gnugo` installed.
// Usage: node scripts/go-strength.ts [--size small|medium|full] [--level easy|normal|hard] [--handicap none|stones2|…] [--games 100] [--gnugo 1]
// The bot takes Black when it is given a handicap; otherwise the two take turns to be Black.
import { spawn } from 'node:child_process';
import { availableParallelism } from 'node:os';
import { parseArgs } from 'node:util';
import { createRng, type BotDifficulty, type Game } from '@boardgamecommons/core';
import { area, cellsOf } from '../packages/games/go/src/board.ts';
import rules, { type State } from '../packages/games/go/src/index.ts';

const go = rules as unknown as Game<any, any, any>;
const { values: o } = parseArgs({ options: { size: { type: 'string', default: 'small' }, level: { type: 'string', default: 'hard' }, handicap: { type: 'string', default: 'none' }, games: { type: 'string', default: '100' }, gnugo: { type: 'string', default: '1' } } });
const COLS = 'ABCDEFGHJKLMNOPQRST';

/** One GNU Go, spoken to over its text protocol. */
function engine(seed: number) {
  const p = spawn('gnugo', ['--mode', 'gtp', '--level', o.gnugo!, '--chinese-rules', '--never-resign', '--seed', String(seed + 1)], { stdio: ['pipe', 'pipe', 'ignore'] });
  let text = '';
  let done: ((s: string) => void) | null = null;
  p.stdout.on('data', (d) => {
    text += d;
    const end = text.indexOf('\n\n');
    if (end < 0) return;
    const answer = text.slice(0, end);
    text = text.slice(end + 2);
    done!(answer);
  });
  return { ask: (line: string) => new Promise<string>((r) => ((done = r), p.stdin.write(`${line}\n`))), stop: () => p.kill() };
}

/** Whether the bot won game `g`, and by how much. */
async function play(g: number): Promise<number> {
  const seats = ['s0', 's1'];
  let s: State = go.setup({ seats, rng: createRng(`strength:${g}`), options: { size: o.size!, handicap: o.handicap!, komi: 'usual' } });
  const n = s.board.w;
  const bot = s.handicap ? 0 : g % 2;
  const gnu = engine(g);
  const name = (x: number, y: number) => `${COLS[x]}${n - y}`;
  await gnu.ask(`boardsize ${n}`);
  await gnu.ask('clear_board');
  await gnu.ask(`komi ${s.komi}`);
  for (const [i, c] of s.board.cells.entries()) if (c) await gnu.ask(`play black ${name(i % n, Math.floor(i / n))}`);
  for (let k = 0; s.phase === 'play'; k++) {
    const at = seats.indexOf(s.toMove);
    const colour = at ? 'white' : 'black';
    let move: any;
    if (at === bot) {
      move = go.computeBotMove(s, s.toMove, createRng(`strength:${g}:${k}`), o.level as BotDifficulty);
      await gnu.ask(`play ${colour} ${move.kind === 'pass' ? 'pass' : name(move.x, move.y)}`);
    } else {
      const said = (await gnu.ask(`genmove ${colour}`)).slice(2).trim();
      move = /^[A-T]\d+$/.test(said) ? { kind: 'place', x: COLS.indexOf(said[0]), y: n - Number(said.slice(1)) } : { kind: 'pass' };
    }
    let res = go.applyMove(s, s.toMove, move, createRng('x'));
    // GNU Go only minds a simple ko, so it may ask for a position that has been before.
    if (!res.ok && at !== bot) (await gnu.ask('undo'), await gnu.ask(`play ${colour} pass`), (res = go.applyMove(s, s.toMove, { kind: 'pass' }, createRng('x'))));
    if (!res.ok) throw new Error(res.error);
    s = res.state;
  }
  const dead = (await gnu.ask('final_status_list dead')).slice(1).trim().split(/\s+/).filter(Boolean).map((v) => (n - Number(v.slice(1))) * n + COLS.indexOf(v[0]));
  gnu.stop();
  let black = -s.komi;
  for (const c of area(cellsOf(s.board, seats), n, dead)) black += c === 1 ? 1 : c === 2 ? -1 : 0;
  return bot === 0 ? black : -black;
}

const games = Number(o.games);
const results: number[] = [];
let next = 0;
await Promise.all(Array.from({ length: availableParallelism() }, async () => {
  while (next < games) results.push(await play(next++));
}));
const share = results.filter((r) => r > 0).length / games;
const middle = results.sort((a, b) => a - b)[games >> 1];
console.log(`${o.size}, ${o.level}, ${o.handicap === 'none' ? 'even' : o.handicap} against GNU Go 3.8 level ${o.gnugo}: won ${(share * 100).toFixed(1)}% of ${games}, give or take ${(196 * Math.sqrt((share * (1 - share)) / games)).toFixed(1)}; middle result ${middle > 0 ? '+' : ''}${middle}`);
