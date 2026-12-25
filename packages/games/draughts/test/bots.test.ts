// Each level must be worth choosing, on both boards. scripts/bot-levels.ts plays the longer run.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRng, type BotDifficulty, type Game } from '@boardgamecommons/core';
import rules, { type State } from '../src/index.ts';

const game = rules as unknown as Game<any, any, any>;
const seats = ['s0', 's1'];

/** Plays on from here, and says who won. */
function playOut(s: State, seed: string, levels: Record<string, BotDifficulty>): string[] {
  for (let n = 0; !game.outcome(s); n++) {
    const res = game.applyMove(s, s.toMove!, game.computeBotMove(s, s.toMove!, createRng(`${seed}:${n}`), levels[s.toMove!]), createRng(seed));
    assert.ok(res.ok, res.ok ? '' : res.error);
    s = res.state;
  }
  return game.outcome(s)!.winners;
}

for (const [kind, normal, hard] of [['english', 60, 30], ['international', 40, 16]] as const)
  test(`each level beats the one below at least 70% of the time, by the ${kind} rules`, () => {
    for (const [high, low, games] of [['normal', 'easy', normal], ['hard', 'normal', hard]] as const) {
      let won = 0;
      for (let g = 0; g < games; g++) {
        const [mine, theirs] = [seats[g % 2], seats[1 - (g % 2)]];
        const winners = playOut(game.setup({ seats, rng: createRng(`${g}`), options: { rules: kind } }) as State, `share:${g}`, { [mine]: high, [theirs]: low });
        if (winners.includes(mine)) won += 1 / winners.length;
      }
      console.log(`${kind}: ${high} beats ${low} ${((won / games) * 100).toFixed(1)}%`);
      assert.ok(won / games >= 0.7);
    }
  });

/** The English board with only these men on it. */
const only = (men: Record<number, string>, toMove = 's0'): State => {
  const s = game.setup({ seats, rng: createRng('x') }) as State;
  return { ...s, toMove, board: s.board.map((_, i) => (men[i + 1] ? `${men[i + 1]}${i + 1}` : null)), history: [] };
};

test('Hard hunts a lone king down with three, before the turns run out', () => {
  for (const seed of ['a', 'b', 'c']) assert.deepEqual(playOut(only({ 1: 'B', 2: 'B', 3: 'B', 18: 'W' }), seed, { s0: 'hard', s1: 'hard' }), ['s0'], seed);
});

test('Hard gives one man to take two', () => {
  const s = only({ 2: 'b', 3: 'b', 4: 'b', 6: 'b', 14: 'w', 15: 'w', 23: 'w', 29: 'w', 31: 'w' });
  assert.deepEqual(game.computeBotMove(s, 's0', createRng('x'), 'hard'), { path: [6, 10] });
});
