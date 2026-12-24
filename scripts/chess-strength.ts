// Measures the Chess bots against Stockfish, a free engine that can be told to play at a given Elo, so ../packages/games/chess/RULES.md can say
// how strong they are. Not part of the checks: it needs `stockfish` installed. Its Elo setting is tuned against other engines, not people.
// Usage: node scripts/chess-strength.ts [--level easy|normal|hard] [--elo 1320] [--movetime 50] [--games 200] [--stockfish /usr/games/stockfish]
// Games come in pairs: the same six opening moves, picked by chance and roughly level, with the colours swapped.
import { spawn } from 'node:child_process';
import { availableParallelism } from 'node:os';
import { parseArgs } from 'node:util';
import { createRng, type BotDifficulty, type Game } from '@boardgamecommons/core';
import { search } from '../packages/games/chess/src/bot.ts';
import { boardOf } from '../packages/games/chess/src/board.ts';
import rules, { type State } from '../packages/games/chess/src/index.ts';

const chess = rules as unknown as Game<any, any, any>;
const { values: o } = parseArgs({ options: { level: { type: 'string', default: 'hard' }, elo: { type: 'string', default: '1320' }, movetime: { type: 'string', default: '50' }, games: { type: 'string', default: '200' }, stockfish: { type: 'string', default: '/usr/games/stockfish' } } });
const SEATS = ['s0', 's1'];
const LETTER: Record<string, string> = { queen: 'q', rook: 'r', bishop: 'b', knight: 'n' };
const KIND = Object.fromEntries(Object.entries(LETTER).map(([kind, letter]) => [letter, kind]));
const uci = (m: any) => `${m.from}${m.to}${m.becomes ? LETTER[m.becomes] : ''}`;

/** One Stockfish, spoken to over its text protocol. */
async function engine() {
  const p = spawn(o.stockfish!, [], { stdio: ['pipe', 'pipe', 'inherit'] });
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
  for (const [name, value] of [['Threads', 1], ['Hash', 16], ['UCI_LimitStrength', 'true'], ['UCI_Elo', o.elo]]) say(`setoption name ${name} value ${value}`);
  return { fresh: () => (say('ucinewgame'), ask('isready', /^readyok/)), move: async (moves: string[]) => (await ask(`position startpos moves ${moves.join(' ')}\ngo movetime ${o.movetime}`, /^bestmove/)).split(' ')[1], stop: () => p.kill() };
}

const play = (s: State, move: any): State => {
  const res = chess.applyMove(s, s.toMove!, move, createRng('x'));
  if (!res.ok) throw new Error(res.error);
  return res.state;
};

/** Six moves by chance that leave neither side much ahead. */
function opening(pair: number): any[] {
  for (let t = 0; ; t++) {
    const rng = createRng(`opening:${pair}:${t}`);
    let s: State = chess.setup({ seats: SEATS, rng });
    const moves: any[] = [];
    while (moves.length < 6 && s.toMove) {
      const legal = chess.getLegalMoves(s, s.toMove).filter((m: any) => m.kind === 'move');
      moves.push(legal[rng.int(legal.length)]);
      s = play(s, moves.at(-1));
    }
    if (s.toMove && Math.abs(search(boardOf(s), s.positions, 'hard', rng).value) < 60) return moves;
  }
}

/** What the bot scored in game `g`: 1, a half or 0. */
async function match(g: number, fish: Awaited<ReturnType<typeof engine>>): Promise<number> {
  await fish.fresh();
  const bot = SEATS[g % 2];
  const start = opening(g >> 1);
  const said: string[] = [];
  let s: State = chess.setup({ seats: SEATS, rng: createRng('x') });
  while (s.toMove) {
    // A draw either could claim is a draw here: neither would be asked at a real table.
    const legal = chess.getLegalMoves(s, s.toMove);
    let move = s.ply < start.length ? start[s.ply] : legal.find((m: any) => m.kind === 'claim');
    if (!move && s.toMove === bot) move = chess.computeBotMove(s, bot, createRng(`strength:${g}:${s.ply}`), o.level as BotDifficulty);
    if (!move) {
      const m = await fish.move(said);
      move = { kind: 'move', from: m.slice(0, 2), to: m.slice(2, 4), ...(m[4] ? { becomes: KIND[m[4]] } : {}) };
    }
    if (move.kind === 'move') said.push(uci(move));
    s = play(s, move);
  }
  const { winners } = chess.outcome(s)!;
  return winners.includes(bot) ? 1 / winners.length : 0;
}

const games = Number(o.games);
const results: number[] = [];
let next = 0;
await Promise.all(Array.from({ length: availableParallelism() }, async () => {
  const fish = await engine();
  while (next < games) results.push(await match(next++, fish));
  fish.stop();
}));
const share = results.reduce((a, b) => a + b, 0) / games;
const error = 1.96 * Math.sqrt(results.reduce((a, r) => a + (r - share) ** 2, 0) / games / games);
const elo = (x: number) => (x <= 0 ? '-∞' : x >= 1 ? '+∞' : String(Math.round(-400 * Math.log10(1 / x - 1))));
const count = (r: number) => results.filter((x) => x === r).length;
console.log(`${o.level} against Stockfish at Elo ${o.elo}, ${o.movetime} ms a move: won ${count(1)}, drew ${count(0.5)}, lost ${count(0)}: ${(share * 100).toFixed(1)}%, give or take ${(error * 100).toFixed(1)}. Elo ${elo(share)} from it, ${elo(share - error)} to ${elo(share + error)}`);
