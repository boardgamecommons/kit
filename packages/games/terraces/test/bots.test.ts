import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRng, type BotDifficulty } from '@boardgamecommons/core';
import terraces, { type State } from '../src/index.ts';

const TIERS = ['easy', 'normal', 'hard'] as const;
const seatsOf = (n: number) => Array.from({ length: n }, (_, i) => `s${i}`);

/** The same table to `seat`, with the other hands and the bag dealt out again. */
function reshuffled(s: State, seat: string, seed: string): State {
  const others = s.seats.filter((x) => x !== seat);
  let pool = createRng(seed).shuffle([...others.flatMap((x) => s.hands[x]), ...s.bag.cards]);
  const hands = { ...s.hands };
  for (const x of others) {
    hands[x] = pool.slice(0, s.hands[x].length);
    pool = pool.slice(s.hands[x].length);
  }
  return { ...s, hands, bag: { cards: pool } };
}

test('no level changes its move when the tiles it cannot see are swapped', () => {
  for (const n of [2, 3, 4]) for (const tier of TIERS) {
    let s = terraces.setup({ seats: seatsOf(n), rng: createRng(`swap:${n}:${tier}`) });
    for (let step = 0; !terraces.outcome(s); step++) {
      const seat = terraces.activeSeats(s)[0];
      const choose = (at: State) => terraces.computeBotMove(at, seat, createRng(`swap:${step}`), tier);
      const move = choose(s);
      assert.ok(terraces.getLegalMoves(s, seat).some((m) => JSON.stringify(m) === JSON.stringify(move)), `${tier}, step ${step}: legal`);
      for (let k = 0; k < 3; k++) {
        const other = reshuffled(s, seat, `${n}:${tier}:${step}:${k}`);
        assert.deepEqual(terraces.projectView(other, seat), terraces.projectView(s, seat), 'the swap is invisible to the seat');
        assert.deepEqual(choose(other), move, `${n} seats, ${tier}, step ${step}: the bot used a hidden tile`);
      }
      const res = terraces.applyMove(s, seat, move, createRng('apply'));
      assert.ok(res.ok, res.ok ? '' : res.error);
      s = res.state;
    }
  }
});

/** The share of two-seat games `high` wins against `low`, taking turns to go first. A tie is half a win. */
function share(high: BotDifficulty, low: BotDifficulty, games: number): number {
  let won = 0;
  for (let g = 0; g < games; g++) {
    const strong = `s${g % 2}`;
    const rng = createRng(`share:${g}`);
    let s = terraces.setup({ seats: seatsOf(2), rng });
    while (!terraces.outcome(s)) {
      const seat = terraces.activeSeats(s)[0];
      const res = terraces.applyMove(s, seat, terraces.computeBotMove(s, seat, rng, seat === strong ? high : low), rng);
      assert.ok(res.ok, res.ok ? '' : res.error);
      s = res.state;
    }
    const { winners } = terraces.outcome(s)!;
    if (winners.includes(strong)) won += 1 / winners.length;
  }
  return won / games;
}

test('over 1,000 games each level beats the one below at least 60% of the time', () => {
  for (const [high, low] of [['normal', 'easy'], ['hard', 'normal']] as const) {
    const won = share(high, low, 1000);
    console.log(`${high} beats ${low} ${(won * 100).toFixed(1)}%`);
    assert.ok(won >= 0.6, `${high} won ${won} against ${low}`);
  }
});
