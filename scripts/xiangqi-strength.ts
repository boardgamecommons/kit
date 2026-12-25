// Measures the Chinese Chess bots against Fairy-Stockfish, a free engine that plays it and can be told to play at a given Elo. Its Elo is its own scale,
// set at Chess: a way to compare one version of a bot with the next, not a rating against people.
// Usage: node scripts/xiangqi-strength.ts [--level easy|normal|hard] [--elo 1000] [--movetime 50] [--games 200] [--engine fairy-stockfish]
// The engine is the "largeboard" program from https://github.com/fairy-stockfish/Fairy-Stockfish/releases. It isn't part of the Kit.
import { spawn } from 'node:child_process';
import { availableParallelism } from 'node:os';
import { parseArgs } from 'node:util';
import { createRng, type BotDifficulty, type Game } from '@boardgamecommons/core';
import { boardOf, from, name, to } from '../packages/games/xiangqi/src/board.ts';
import rules, { type State } from '../packages/games/xiangqi/src/index.ts';

const xiangqi = rules as unknown as Game<any, any, any>;
const { values: o } = parseArgs({ options: { level: { type: 'string', default: 'hard' }, elo: { type: 'string', default: '1000' }, movetime: { type: 'string', default: '50' }, games: { type: 'string', default: '200' }, engine: { type: 'string', default: 'fairy-stockfish' } } });
const SEATS = ['s0', 's1'];
const move = (text: string) => { const [, from, to] = /^([a-i]\d+)([a-i]\d+)$/.exec(text)!; return { kind: 'move', from, to }; };

async function engine() {
  const p = spawn(o.engine!, [], { stdio: ['pipe', 'pipe', 'inherit'] });
  let text = '';
  let waiting: { until: RegExp; done: (line: string) => void } | null = null;
  p.stdout.on('data', (d) => {
    text += d;
    for (let end = text.indexOf('\n'); end >= 0; end = text.indexOf('\n')) {
      const line = text.slice(0, end).trim();
      text = text.slice(end + 1);
      if (waiting?.until.test(line)) waiting.done(line);
    }
  });
  const say = (line: string) => p.stdin.write(`${line}\n`);
  const ask = (line: string, until: RegExp) => new Promise<string>((done) => ((waiting = { until, done }), say(line)));
  await ask('uci', /^uciok/);
  for (const [name, value] of [['Threads', 1], ['Hash', 16], ['UCI_Variant', 'xiangqi'], ['UCI_LimitStrength', 'true'], ['UCI_Elo', o.elo]]) say(`setoption name ${name} value ${value}`);
  return { fresh: () => (say('ucinewgame'), ask('isready', /^readyok/)), move: async (moves: string[]) => (await ask(`position startpos moves ${moves.join(' ')}\ngo movetime ${o.movetime}`, /^bestmove/)).split(' ')[1], stop: () => p.kill() };
}

const play = (s: State, m: any): State => {
  const res = xiangqi.applyMove(s, s.toMove!, m, createRng('x'));
  if (!res.ok) throw new Error(`${JSON.stringify(m)}: ${res.error}`);
  return res.state;
};

/** Six moves by chance in which nothing is taken or left to be taken. Both players get each opening once. */
function opening(pair: number): any[] {
  const rng = createRng(`opening:${pair}`);
  let s: State = xiangqi.setup({ seats: SEATS, rng });
  const moves: any[] = [];
  while (moves.length < 6) {
    const b = boardOf(s);
    const quiet = b.legal().filter((m) => {
      if (b.at[to(m)]) return false;
      b.play(m);
      const safe = !b.check() && !b.threats().length;
      b.back();
      return safe;
    });
    const m = quiet[rng.int(quiet.length)];
    moves.push({ kind: 'move', from: name(from(m)), to: name(to(m)) });
    s = play(s, moves.at(-1));
  }
  return moves;
}

/** What the bot scored in game `g`: 1, a half or 0. */
async function match(g: number, fish: Awaited<ReturnType<typeof engine>>): Promise<number> {
  await fish.fresh();
  const bot = SEATS[g % 2];
  const start = opening(g >> 1);
  const said: string[] = [];
  let s: State = xiangqi.setup({ seats: SEATS, rng: createRng('x') });
  while (s.toMove) {
    const m = start[s.ply] ?? (s.toMove === bot ? xiangqi.computeBotMove(s, bot, createRng(`strength:${g}:${s.ply}`), o.level as BotDifficulty) : move(await fish.move(said)));
    if (m.kind === 'move') said.push(m.from + m.to);
    s = play(s, m);
  }
  ends.push(s.end!.how);
  const { winners } = xiangqi.outcome(s)!;
  return winners.includes(bot) ? 1 / winners.length : 0;
}

const games = Number(o.games);
const results: number[] = [];
const ends: string[] = [];
let next = 0;
await Promise.all(Array.from({ length: availableParallelism() }, async () => {
  const fish = await engine();
  while (next < games) results.push(await match(next++, fish));
  fish.stop();
}));
const share = results.reduce((a, b) => a + b, 0) / games;
const error = 1.96 * Math.sqrt(results.reduce((a, r) => a + (r - share) ** 2, 0) / games / games);
const count = (r: number) => results.filter((x) => x === r).length;
const how: Record<string, number> = {};
for (const e of ends) how[e] = (how[e] ?? 0) + 1;
console.log(how, `${o.level} against Fairy-Stockfish at Elo ${o.elo}, ${o.movetime} ms a move: won ${count(1)}, drew ${count(0.5)}, lost ${count(0)}: ${(share * 100).toFixed(1)}%, give or take ${(error * 100).toFixed(1)}`);
