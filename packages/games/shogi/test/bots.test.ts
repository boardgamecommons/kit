// Each level must be worth choosing, and the bots must finish what they start. scripts/bot-levels.ts plays the longer run, and
// scripts/shogi-strength.ts measures them against Fairy-Stockfish.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRng, type BotDifficulty, type Game } from '@boardgamecommons/core';
import { boardOf, fromSfen, KINDS, name, SQUARES, writtenMan } from '../src/board.ts';
import rules, { type State } from '../src/index.ts';

const game = rules as unknown as Game<any, any, any>;
const seats = ['s0', 's1'];
const LEVELS = ['easy', 'normal', 'hard'] as const;

/** A match that stands as a position in SFEN. Pieces are named by where they are. */
function at(sfen: string): State {
  const b = fromSfen(sfen);
  const hands = [0, 1].map((side) => KINDS.flatMap((_, kind) => (kind && kind < 8 ? Array.from({ length: b.hand[side * 8 + kind] }, (_, i) => `${writtenMan(kind + side * 16)}${kind}${i}`) : []))) as State['hands'];
  return { ...game.setup({ seats, rng: createRng('at') }), board: SQUARES.map((sq) => (b.at[sq] ? writtenMan(b.at[sq]) + name(sq) : null)), hands, ply: b.side, toMove: seats[b.side], positions: b.side ? [-1, b.key] : [b.key], checks: b.side ? '00' : '0' };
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
  for (const [high, low, games] of [['normal', 'easy', 20], ['hard', 'normal', 20]] as const) {
    const won = share(high, low, games);
    console.log(`${high} beats ${low} ${(won * 100).toFixed(1)}%`);
    assert.ok(won >= 0.7);
  }
});

test('hard finds mate in two by dropping gold and silver, whatever is played', () => {
  let s = at('4k4/9/4P4/9/9/9/9/9/4K4 b 2GS 1');
  s = play(s, bot(s));
  assert.ok(boardOf(s).check());
  for (let n = 0; s.toMove && n < 6; n++) s = play(s, s.toMove === 's0' ? bot(s) : bot(s, 'normal'));
  assert.deepEqual(s.end, { how: 'checkmate', winner: 's0' });
  assert.ok(s.ply <= 5, `took ${s.ply} moves`);
});

test('normal and hard take a rook that hangs, and see mate in one', () => {
  for (const level of ['normal', 'hard'] as const) {
    assert.equal(bot(at('4k4/9/9/4r4/9/9/9/4R4/4K4 b - 1'), level).to, '5d');
    const mate = play(at('4k4/9/4P4/9/9/9/9/9/4K4 b G 1'), bot(at('4k4/9/4P4/9/9/9/9/9/4K4 b G 1'), level));
    assert.equal(mate.end?.how, 'checkmate', level);
  }
});

test('a bot whose king has got there wins by entering', () => {
  for (const level of LEVELS) assert.deepEqual(bot(at('K1GGSS3/PPPPP4/R8/9/9/9/9/9/8k b RB4P 1'), level), { kind: 'enter' });
});

test('the same seed plays the same move, however often it is asked', () => {
  const s = at('l6nl/5+P1gk/2np1S3/p1p4Pp/3P2Sp1/1PPb2P1P/P5GS1/R8/LN4bKL w RGgsn5p 1');
  for (const level of LEVELS) for (const seed of ['one', 'two']) assert.deepEqual(bot(s, level, seed), bot(structuredClone(s), level, seed));
});
