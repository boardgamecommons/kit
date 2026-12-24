// Each level must be worth choosing, and the bots must finish what they start. scripts/bot-levels.ts plays the longer run, and
// scripts/chess-strength.ts measures them against Stockfish.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRng, type BotDifficulty, type Game } from '@boardgamecommons/core';
import { fromFen, name } from '../src/board.ts';
import rules, { type State } from '../src/index.ts';

const game = rules as unknown as Game<any, any, any>;
const seats = ['s0', 's1'];
const LEVELS = ['easy', 'normal', 'hard'] as const;

/** A match that stands as a position in Forsyth-Edwards notation. Men are named by the squares they stand on. */
function at(fen: string, more: Partial<State> = {}): State {
  const [, turn, castling, passing, quiet] = fen.split(' ');
  const b = fromFen(fen);
  const cells = Array.from({ length: 64 }, (_, i) => {
    const sq = (i >> 3) * 16 + (i & 7);
    return b.at[sq] ? `${' PNBRQK  pnbrqk'[b.at[sq]]}${name(sq)}` : null;
  });
  const black = turn === 'b';
  return {
    ...game.setup({ seats, rng: createRng('at') }), board: { w: 8, h: 8, cells }, toMove: seats[Number(black)], castling: castling === '-' ? '' : castling, passing: passing === '-' ? null : passing,
    quiet: Number(quiet), ply: 40 + Number(black), positions: [b.key], ...more,
  };
}
const bot = (s: State, level: BotDifficulty = 'hard', seed = 'b') => game.computeBotMove(s, s.toMove!, createRng(seed), level);
const play = (s: State, move: unknown): State => {
  const res = game.applyMove(s, s.toMove!, move, createRng('p'));
  assert.ok(res.ok, res.ok ? '' : res.error);
  return res.state;
};

function share(high: BotDifficulty, low: BotDifficulty, games: number): number {
  let won = 0;
  for (let g = 0; g < games; g++) {
    const rng = createRng(`share:${g}`);
    let s: State = game.setup({ seats, rng });
    while (s.toMove) s = play(s, game.computeBotMove(s, s.toMove, rng, s.toMove === seats[g % 2] ? high : low));
    const { winners } = game.outcome(s)!;
    if (winners.includes(seats[g % 2])) won += 1 / winners.length;
  }
  return won / games;
}

test('each level beats the one below at least 70% of the time', () => {
  for (const [high, low, games] of [['normal', 'easy', 60], ['hard', 'normal', 30]] as const) {
    const won = share(high, low, games);
    console.log(`${high} beats ${low} ${(won * 100).toFixed(1)}%`);
    assert.ok(won >= 0.7);
  }
});

test('hard finds mate in two, whatever Black tries', () => {
  // Two rooks walk a king to the edge.
  let s = at('7k/8/8/8/8/8/R7/1R4K1 w - - 0 1');
  s = play(s, bot(s));
  for (const reply of game.getLegalMoves(s, 's1').filter((m) => m.kind === 'move')) {
    const next = play(s, reply);
    assert.equal(play(next, bot(next)).end?.how, 'checkmate', `after ${reply.from} ${reply.to}`);
  }
});

test('a queen is taken when she hangs, and saved when she is attacked', () => {
  const s = at('rnb1kbnr/pppp1ppp/8/4p3/4P2q/5N2/PPPP1PPP/RNBQKB1R w KQkq - 0 3');
  for (const level of ['normal', 'hard'] as const) assert.deepEqual(bot(s, level), { kind: 'move', from: 'f3', to: 'h4' });
  // The same queen, with Black to move.
  const saved = bot(at('rnb1kbnr/pppp1ppp/8/4p3/4P2q/5N2/PPPP1PPP/RNBQKB1R b KQkq - 0 3'));
  assert.equal(saved.from, 'h4');
});

test('a draw is taken when losing and turned down when winning', () => {
  const lost = 'k7/8/8/8/8/8/4R3/K6R b - - 0 1';
  const won = 'k7/8/8/8/8/8/4R3/K6R w - - 0 1';
  for (const level of LEVELS) {
    assert.deepEqual(bot(at(lost, { offer: 's0' }), level), { kind: 'accept' });
    assert.equal(bot(at(won, { offer: 's1' }), level).kind, 'move');
    // The position has stood three times.
    const thrice = (fen: string) => at(fen.replace(' 0 1', ' 20 1'), { positions: Array(3).fill(fromFen(fen).key) });
    assert.deepEqual(bot(thrice(lost), level), { kind: 'claim' });
    assert.equal(bot(thrice(won), level).kind, 'move');
  }
});

test('the same seed plays the same move, however often it is asked', () => {
  const s = at('r4rk1/1pp1qppp/p1np1n2/2b1p1B1/2B1P1b1/P1NP1N2/1PP1QPPP/R4RK1 w - - 0 10');
  for (const level of LEVELS) for (const seed of ['one', 'two']) assert.deepEqual(bot(s, level, seed), bot(structuredClone(s), level, seed));
});

test('hard mates a bare king with a queen or a rook, long before a draw by fifty moves', () => {
  for (const fen of ['8/8/8/3k4/8/8/8/Q3K3 w - - 0 1', '8/8/8/3k4/8/8/8/R3K3 w - - 0 1', '4k3/8/8/8/4K3/8/8/7r b - - 0 1']) {
    let s = at(fen);
    const from = s.ply;
    while (s.toMove) s = play(s, bot(s));
    assert.equal(s.end?.how, 'checkmate', fen);
    console.log(`${fen}: mate in ${Math.ceil((s.ply - from) / 2)}`);
  }
});
