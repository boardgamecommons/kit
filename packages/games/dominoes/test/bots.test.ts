import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRng, type BotDifficulty, type OptionValues } from '@boardgamecommons/core';
import { dominoes } from '@boardgamecommons/tabletop';
import game, { type State } from '../src/index.ts';
import { redealt } from './hidden.ts';

const TIERS = ['easy', 'normal', 'hard'] as const;
const seatsOf = (n: number) => Array.from({ length: n }, (_, i) => `s${i}`);
const TABLES: [number, OptionValues][] = [[2, {}], [3, { rules: 'block' }], [4, { rules: 'fives', pairs: true }], [2, { rules: 'fives', nine: true }]];

test('no level plays differently when the tiles it cannot see are swapped', () => {
  let changed = 0;
  for (const tier of TIERS)
    for (const [n, options] of TABLES) {
      let st = game.setup({ seats: seatsOf(n), rng: createRng(`swap:${tier}:${n}`), options });
      for (let step = 0; step < 60 && !game.outcome(st); step++) {
        const [seat] = game.activeSeats(st);
        const choose = (s: State) => game.computeBotMove!(s, seat, createRng(`swap:${tier}:${step}`), tier);
        const move = choose(st);
        assert.ok(game.getLegalMoves(st, seat).some((m) => JSON.stringify(m) === JSON.stringify(move)), `${tier}, step ${step}: ${JSON.stringify(move)} is not legal`);
        // A draw and a pass are decided by the rules, from the player's own tiles, so only a choice is worth swapping for.
        if (st.phase === 'play') {
          const other = redealt(st, seat, `${tier}:${step}`);
          assert.deepEqual(game.projectView(other, seat), game.projectView(st, seat), 'the swap is invisible to the seat');
          if (game.getLegalMoves(st, seat).length > 1 && JSON.stringify(other.hands) !== JSON.stringify(st.hands)) changed++;
          assert.deepEqual(choose(other), move, `${tier}, step ${step}: the bot used a hidden tile`);
        }
        const res = game.applyMove(st, seat, move, createRng(`swap:apply:${step}`));
        assert.ok(res.ok, res.ok ? '' : res.error);
        st = res.state;
      }
    }
  assert.ok(changed > 150, `only ${changed} choices were made with hidden tiles swapped`);
});

test('normal and hard take the points in Fives, and go out when they can', () => {
  const base = game.setup({ seats: seatsOf(2), rng: createRng('sense'), options: { rules: 'fives' } });
  const line = dominoes.join(dominoes.lead('6-3'), '4-3', 'right')!;
  const used = new Set(['6-3', '4-3', '4-4', '6-1', '4-2']);
  const rest = dominoes.set(6).filter((t) => !used.has(t));
  const st: State = { ...base, line, must: null, leader: 's0', turn: 's0', hands: { s0: ['4-4', '6-1', '4-2'], s1: rest.slice(0, 5) }, yard: rest.slice(5) };
  for (const tier of ['normal', 'hard'] as const) {
    // 1 and 4 make five; 6 and 8, or 6 and 2, make nothing.
    assert.deepEqual(game.computeBotMove!(st, 's0', createRng('x'), tier), { kind: 'play', tile: '6-1', end: 'left' }, tier);
  }
});

test('hard uses what a player could not play', () => {
  const base = game.setup({ seats: seatsOf(2), rng: createRng('lacks'), options: { rules: 'block' } });
  // The other player has shown they hold no 1 and no 2. Leaving those open shuts them out.
  const line = dominoes.join(dominoes.lead('5-2'), '5-4', 'left')!;
  const hands = { s0: ['4-1', '4-3', '1-0'], s1: ['6-6', '6-5', '6-3', '5-5'] };
  const used = new Set(['5-2', '5-4', ...hands.s0, ...hands.s1]);
  const st: State = { ...base, line, must: null, leader: 's0', turn: 's0', hands, yard: dominoes.set(6).filter((t) => !used.has(t)), lacks: { s0: [], s1: [1, 2] } };
  assert.deepEqual(game.computeBotMove!(st, 's0', createRng('x'), 'hard'), { kind: 'play', tile: '4-1', end: 'left' });
});

/** The share of games won by `high` against `low`, taking turns at each seat. */
function share(high: BotDifficulty, low: BotDifficulty, games: number, options?: OptionValues, n = 2): number {
  let won = 0;
  for (let g = 0; g < games; g++) {
    const seats = seatsOf(n);
    const strong = seats.filter((_, i) => i % 2 === g % 2);
    const rng = createRng(`share:${g}`);
    let st = game.setup({ seats, rng, options });
    while (!game.outcome(st)) {
      const [seat] = game.activeSeats(st);
      const res = game.applyMove(st, seat, game.computeBotMove!(st, seat, rng, strong.includes(seat) ? high : low), rng);
      assert.ok(res.ok, res.ok ? '' : res.error);
      st = res.state;
    }
    won += strong.includes(game.outcome(st)!.winners[0]) ? 1 : 0;
  }
  return won / games;
}

// The seeds are fixed, so these cannot flake. `node scripts/bot-levels.ts dominoes` plays the games behind them.
test('each level beats the one below', () => {
  const normal = share('normal', 'easy', 200);
  const hard = share('hard', 'normal', 60);
  const pairs = share('normal', 'easy', 200, { rules: 'fives', pairs: true }, 4);
  console.log(`normal beats easy ${(normal * 100).toFixed(0)}%, ${(pairs * 100).toFixed(0)}% in pairs at Fives, and hard beats normal ${(hard * 100).toFixed(0)}%`);
  assert.ok(normal >= 0.6, `normal won ${normal}`);
  assert.ok(pairs >= 0.6, `normal won ${pairs} in pairs`);
  assert.ok(hard >= 0.7, `hard won ${hard}`);
});
