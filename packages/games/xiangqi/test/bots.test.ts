// Each level must be worth choosing, and the bots must finish what they start. scripts/bot-levels.ts plays the longer run, and
// scripts/xiangqi-strength.ts measures them against Fairy-Stockfish.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRng, type BotDifficulty } from '@boardgamecommons/core';
import type { State } from '../src/index.ts';
import { at, game, read, seats } from './at.ts';

const LEVELS = ['easy', 'normal', 'hard'] as const;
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

test('hard finds the win in two with a pair of chariots, whatever is played', () => {
  let s = at('4g4/9/R8/9/9/9/9/9/9/1R1G5 w');
  const first = s.ply;
  while (s.toMove && s.ply < first + 6) s = play(s, bot(s, s.toMove === 's0' ? 'hard' : 'normal'));
  // Leaving no move at all wins as well as mate does.
  assert.equal(s.end?.winner, 's0');
  assert.ok(s.ply - first <= 3, `took ${s.ply - first} moves`);
});

test('normal and hard take a chariot that hangs, and see mate in one', () => {
  for (const level of ['normal', 'hard'] as const) {
    assert.equal(bot(at('3g5/9/9/4r4/9/9/4R4/9/9/5G3 w'), level).to, 'e7');
    const s = at('4g4/R8/9/9/9/9/9/9/9/1R1G5 w');
    assert.equal(play(s, bot(s, level)).end?.how, 'checkmate', level);
  }
});

test('no bot repeats itself into a loss while it has another move', () => {
  let s = at('4g4/9/9/9/9/9/9/9/9/R2G5 w');
  for (const m of 'a1a10 e10e9 a10a9 e9e10 a9a10 e10e9 a10a9 e9e10'.split(' ')) s = play(s, read(m));
  assert.equal(game.projectView(s, 's0').last[0].winner, 's1');
  for (const level of LEVELS) for (let k = 0; k < 40; k++) assert.notEqual(play(s, bot(s, level, `r${k}`)).end?.winner, 's1');
});

test('a bot takes a draw when it is behind, and plays on when it isn’t', () => {
  for (const level of LEVELS) {
    assert.deepEqual(bot({ ...at('3g5/9/9/9/h8/9/9/9/9/R3GA2R b'), offer: 's0' }, level), { kind: 'accept' }, level);
    assert.equal(bot({ ...at('r2g4r/9/9/9/9/9/9/H8/9/4G4 b'), offer: 's0' }, level).kind, 'move', level);
  }
});

test('the same seed plays the same move, however often it is asked', () => {
  const s = at('2e1gae2/4a4/1ch1c1h2/s1s1s1s1s/r7r/2S3S2/S3S3S/1C1CH1H2/4A4/R1E1GAE1R w');
  for (const level of LEVELS) for (const seed of ['one', 'two']) assert.deepEqual(bot(s, level, seed), bot(structuredClone(s), level, seed));
});
