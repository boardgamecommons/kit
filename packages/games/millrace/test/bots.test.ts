// What the bots are for: they fill a seat and measure the levels, from their own seat's view alone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRng, type Rng } from '@boardgamecommons/core';
import game, { type Held, type Move, type State } from '../src/index.ts';

const bot = (st: State, seat: string, rng: Rng): Move => game.computeBotMove(st, seat, rng);
const anything = (st: State, seat: string, rng: Rng): Move => { const legal = game.getLegalMoves(st, seat); return legal[rng.int(legal.length)]; };

/** How often a table wins, over every valley with one to four players. */
function rate(level: number, choose: typeof bot, games: number): number {
  let [won, all] = [0, 0];
  for (let k = 0; k < games; k++)
    for (let valley = 1; valley <= 10; valley++) {
      const rng = createRng(`rate-${k}-${valley}`);
      let st = game.setup({ seats: Array.from({ length: 1 + ((k + valley) % 4) }, (_, i) => `s${i}`), rng, options: { valley, level } });
      while (!game.outcome(st)) {
        const seat = game.activeSeats(st)[0];
        const res = game.applyMove(st, seat, choose(st, seat, rng), rng);
        assert.ok(res.ok);
        st = res.state;
      }
      won += Number(st.phase === 'won');
      all++;
    }
  return won / all;
}

test('bots win less at every level, from about four games in five to about one in six', () => {
  const rates = [1, 2, 3, 4, 5].map((level) => rate(level, bot, 40));
  console.log(rates.map((r) => `${Math.round(r * 100)}%`).join(' '));
  for (let i = 1; i < rates.length; i++) assert.ok(rates[i] < rates[i - 1] - 0.03, `level ${i + 1} is harder than level ${i}`);
  // 400 games a level leave a few points either way.
  assert.ok(rates[0] > 0.7 && rates[0] < 0.86, `level 1: ${rates[0]}`);
  assert.ok(rates[4] > 0.11 && rates[4] < 0.25, `level 5: ${rates[4]}`);
});

test('playing well matters: moves made at random hardly ever win', () => assert.ok(rate(1, anything, 12) < 0.2));

test('a bot chooses from its own view: what it can’t see changes nothing', () => {
  for (let k = 0; k < 12; k++) {
    const rng = createRng(`view-${k}`);
    let st = game.setup({ seats: ['s0', 's1', 's2'], rng, options: { valley: 1 + (k % 10), level: 2 } });
    for (let n = 0; n < 12 && !game.outcome(st); n++) {
      const seat = game.activeSeats(st).at(-1)!;
      const blank = (c: Held): Held => (c.shown ? c : { ...c, face: `A2.${c.n}` });
      const hidden: State = {
        ...st,
        hands: Object.fromEntries(st.seats.map((s) => [s, s === seat ? st.hands[s] : st.hands[s].map(blank)])),
        piles: Object.fromEntries(st.seats.map((s) => [s, st.piles[s].map(blank)])),
        wind: st.wind.map(blank),
        laid: st.laid.map((c) => (c.seat === seat ? c : { ...c, ...blank(c), bag: !c.bag })),
      };
      const move = bot(st, seat, createRng('same'));
      assert.deepEqual(bot(hidden, seat, createRng('same')), move);
      const res = game.applyMove(st, seat, move, rng);
      assert.ok(res.ok);
      st = res.state;
    }
  }
});

test('every strength of bot plays legal moves with every number of players', () => {
  for (const difficulty of ['easy', 'normal', 'hard'] as const)
    for (const n of [1, 2, 3, 4]) {
      const rng = createRng(`legal-${n}`);
      let st = game.setup({ seats: Array.from({ length: n }, (_, i) => `s${i}`), rng, options: { valley: 10, level: 5 } });
      while (!game.outcome(st)) {
        const seat = game.activeSeats(st)[0];
        const res = game.applyMove(st, seat, game.computeBotMove(st, seat, rng, difficulty), rng);
        assert.ok(res.ok, res.ok ? '' : res.error);
        st = res.state;
      }
    }
});
