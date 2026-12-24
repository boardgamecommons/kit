// Each level must be worth choosing. scripts/bot-levels.ts plays the longer run.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRng, type BotDifficulty, type Game } from '@boardgamecommons/core';
import rules from '../src/index.ts';

const game = rules as unknown as Game<any, any, any>;
const seats = ['s0', 's1'];

function share(high: BotDifficulty, low: BotDifficulty, games: number): number {
  let won = 0;
  for (let g = 0; g < games; g++) {
    const rng = createRng(`share:${g}`);
    let s = game.setup({ seats, rng });
    while (!game.outcome(s)) {
      const move = game.computeBotMove(s, s.toMove, rng, s.toMove === seats[g % 2] ? high : low);
      const res = game.applyMove(s, s.toMove, move, rng);
      assert.ok(res.ok, res.ok ? '' : res.error);
      s = res.state;
    }
    const { winners } = game.outcome(s)!;
    if (winners.includes(seats[g % 2])) won += 1 / winners.length;
  }
  return won / games;
}

test('each level beats the one below at least 60% of the time', () => {
  for (const [high, low, games] of [['normal', 'easy', 200], ['hard', 'normal', 100]] as const) {
    const won = share(high, low, games);
    console.log(`${high} beats ${low} ${(won * 100).toFixed(1)}%`);
    assert.ok(won >= 0.6);
  }
});

test('hard takes a corner it is offered', () => {
  const cells = Array(64).fill(null);
  Object.assign(cells, { 1: 's1', 2: 's0', 27: 's1', 28: 's0', 35: 's0', 36: 's1' });
  const s = { ...game.setup({ seats, rng: createRng('c') }), board: { w: 8, h: 8, cells } };
  assert.deepEqual(game.computeBotMove(s, 's0', createRng('c'), 'hard'), { kind: 'place', x: 0, y: 0 });
});
