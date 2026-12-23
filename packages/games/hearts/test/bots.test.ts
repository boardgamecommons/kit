import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRng, type BotDifficulty } from '@boardgamecommons/core';
import hearts from '../src/index.ts';

const SEATS = ['s0', 's1', 's2', 's3'];
const TIERS = ['easy', 'normal', 'hard'] as const;
type State = ReturnType<typeof hearts.setup>;

/** The same table to `seat`, with the other three hands (and what they have picked to pass) dealt out again. */
function reshuffled(st: State, seat: string, seed: string): State {
  const others = SEATS.filter((s) => s !== seat);
  let pool = createRng(seed).shuffle(others.flatMap((s) => st.zones[`hand:${s}`]));
  const next: State = { ...st, zones: { ...st.zones }, picks: { ...st.picks } };
  for (const s of others) {
    const size = st.zones[`hand:${s}`].length;
    next.zones[`hand:${s}`] = pool.slice(0, size);
    next.picks[s] = pool.slice(0, st.picks[s].length);
    pool = pool.slice(size);
  }
  return next;
}

test('no level changes its move when the cards it cannot see are swapped', () => {
  let moved = 0;
  for (const tier of TIERS) {
    let st = hearts.setup({ seats: SEATS, rng: createRng(`swap:${tier}`) });
    for (let step = 0; st.handNo < 2; step++) {
      const seat = hearts.activeSeats(st)[0];
      const choose = (s: State) => hearts.computeBotMove(s, seat, createRng(`swap:${tier}:${step}`), tier);
      const move = choose(st);
      for (let k = 0; k < 3; k++) {
        const other = reshuffled(st, seat, `${tier}:${step}:${k}`);
        assert.deepEqual(hearts.projectView(other, seat), hearts.projectView(st, seat), 'the swap is invisible to the seat');
        if (JSON.stringify(other.zones) !== JSON.stringify(st.zones)) moved++;
        assert.deepEqual(choose(other), move, `${tier}, step ${step}: the bot used a hidden card`);
      }
      const res = hearts.applyMove(st, seat, move, createRng(`swap:apply:${step}`));
      assert.ok(res.ok, res.ok ? '' : res.error);
      st = res.state;
    }
  }
  assert.ok(moved > 500, `only ${moved} swaps changed a hidden card`);
});

/** The share of games won by the two seats playing `high` against two playing `low`. */
function share(high: BotDifficulty, low: BotDifficulty, games: number): number {
  let won = 0;
  for (let g = 0; g < games; g++) {
    const strong = [['s0', 's2'], ['s1', 's3'], ['s0', 's1'], ['s2', 's3'], ['s0', 's3'], ['s1', 's2']][g % 6];
    const rng = createRng(`share:${g}`);
    let st = hearts.setup({ seats: SEATS, rng });
    while (!hearts.outcome(st)) {
      const seat = hearts.activeSeats(st)[0];
      const res = hearts.applyMove(st, seat, hearts.computeBotMove(st, seat, rng, strong.includes(seat) ? high : low), rng);
      assert.ok(res.ok, res.ok ? '' : res.error);
      st = res.state;
    }
    const { winners } = hearts.outcome(st)!;
    won += winners.filter((s) => strong.includes(s)).length / winners.length;
  }
  return won / games;
}

// The seeds are fixed, so these cannot flake. `node scripts/bot-levels.ts` plays the thousand games behind them.
test('each level beats the one below', () => {
  const normal = share('normal', 'easy', 200);
  const hard = share('hard', 'normal', 60);
  console.log(`normal beats easy ${(normal * 100).toFixed(0)}%, hard beats normal ${(hard * 100).toFixed(0)}%`);
  assert.ok(normal >= 0.6, `normal won ${normal}`);
  assert.ok(hard >= 0.6, `hard won ${hard}`);
});
