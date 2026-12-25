import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRng, type BotDifficulty } from '@boardgamecommons/core';
import gin, { type State } from '../src/index.ts';
import { redealt } from './hidden.ts';

const seats = ['s0', 's1'];

test('no level takes, throws, knocks or lays off differently when what it cannot see is swapped', () => {
  let [moved, laid] = [0, 0];
  for (const tier of ['easy', 'normal', 'hard'] as const)
    for (let g = 0; g < 3; g++) {
      let st = gin.setup({ seats, rng: createRng(`swap:${tier}:${g}`), options: { oklahoma: g === 2 } });
      for (let step = 0; st.handNo < 3 && !gin.outcome(st); step++) {
        const [seat] = gin.activeSeats(st);
        const choose = (s: State) => gin.computeBotMove(s, seat, createRng(`${tier}:${step}`), tier);
        const move = choose(st);
        assert.ok(gin.getLegalMoves(st, seat).some((m) => JSON.stringify(m) === JSON.stringify(move)), `${tier}, step ${step}: ${JSON.stringify(move)} is not legal`);
        if (st.phase === 'layoff') laid++;
        for (let k = 0; k < 3; k++) {
          const other = redealt(st, seat, `${tier}:${step}:${k}`);
          assert.deepEqual(gin.projectView(other, seat), gin.projectView(st, seat), 'the swap is invisible to the seat');
          if (JSON.stringify(other.zones) !== JSON.stringify(st.zones)) moved++;
          assert.deepEqual(choose(other), move, `${tier}, step ${step}: the bot used something hidden`);
        }
        const res = gin.applyMove(st, seat, move, createRng(`swap:apply:${step}`));
        assert.ok(res.ok, res.ok ? '' : res.error);
        st = res.state;
      }
    }
  assert.ok(moved > 1000 && laid > 3, `${moved} swaps changed something hidden, ${laid} times to lay off`);
});

/** The share of games won by one seat at `high` against the other at `low`, changing seats each game. */
function share(high: BotDifficulty, low: BotDifficulty, games: number): number {
  let won = 0;
  for (let g = 0; g < games; g++) {
    const strong = seats[g % 2];
    const rng = createRng(`share:${g}`);
    let st = gin.setup({ seats, rng });
    while (!gin.outcome(st)) {
      const [seat] = gin.activeSeats(st);
      const res = gin.applyMove(st, seat, gin.computeBotMove(st, seat, rng, seat === strong ? high : low), rng);
      assert.ok(res.ok, res.ok ? '' : res.error);
      st = res.state;
    }
    won += gin.outcome(st)!.winners.includes(strong) ? 1 : 0;
  }
  return won / games;
}

// The seeds are fixed, so these cannot flake. RULES.md has the result over more games.
test('each level beats the one below', () => {
  const normal = share('normal', 'easy', 200);
  const hard = share('hard', 'normal', 200);
  console.log(`normal beats easy ${(normal * 100).toFixed(0)}%, hard beats normal ${(hard * 100).toFixed(0)}%`);
  assert.ok(normal >= 0.7, `normal won ${normal}`);
  assert.ok(hard >= 0.57, `hard won ${hard}`);
});
