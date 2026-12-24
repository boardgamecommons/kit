// Each level must be worth choosing. scripts/bot-levels.ts plays the longer run.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRng, type BotDifficulty, type Game } from '@boardgamecommons/core';
import rules from '../src/index.ts';

const game = rules as unknown as Game<any, any, any>;

/** The share of games the better level wins, one side each. */
function share(seats: string[], high: BotDifficulty, low: BotDifficulty, games: number): number {
  let won = 0;
  for (let g = 0; g < games; g++) {
    const strong = (seat: string) => seats.indexOf(seat) % 2 === g % 2;
    let s = game.setup({ seats, rng: createRng('b'), options: { rounds: 2 } });
    for (let i = 0; !game.outcome(s); i++) {
      const seat = game.activeSeats(s)[0];
      const move = game.computeBotMove(s, seat, createRng(`${g}:${i}:bot`), strong(seat) ? high : low);
      const res = game.applyMove(s, seat, move, createRng(`${g}:${i}:finger`));
      assert.ok(res.ok, res.ok ? '' : res.error);
      s = res.state;
    }
    const { winners } = game.outcome(s)!;
    won += winners.filter(strong).length / winners.length;
  }
  return won / games;
}

test('each level beats the one below at least 60% of the time, alone and in pairs', () => {
  for (const seats of [['s0', 's1'], ['s0', 's1', 's2', 's3']])
    for (const [high, low] of [['normal', 'easy'], ['hard', 'normal']] as const) {
      const won = share(seats, high, low, 60);
      console.log(`${seats.length} seats: ${high} beats ${low} ${(won * 100).toFixed(1)}%`);
      assert.ok(won >= 0.6);
    }
});

test('hard goes for the hole on an empty board, and for a rival disc when there is one', () => {
  const s = game.setup({ seats: ['s0', 's1'], rng: createRng('h') });
  const rival = { ...s, taken: 2, discs: [{ x: 6000, y: 0, side: 1, id: 'r' }] };
  let [twenties, hits] = [0, 0];
  for (let i = 0; i < 40; i++) {
    const play = (at: any) => (game.applyMove(at, 's0', game.computeBotMove(at, 's0', createRng(`h${i}`), 'hard'), createRng(`f${i}`)) as any).events[0];
    twenties += play(s).twenties;
    hits += play(rival).hit ? 1 : 0;
  }
  assert.ok(twenties >= 24 && hits >= 34, `${twenties} twenties and ${hits} hits of 40`);
});
