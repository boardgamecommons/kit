// Each level must be worth choosing. scripts/bot-levels.ts plays the longer run.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRng, type BotDifficulty } from '@boardgamecommons/core';
import { read, type Position } from '../src/board.ts';
import { chooseTurn, wantsToDouble, wantsToTake } from '../src/bot.ts';
import backgammon from '../src/index.ts';

const game = backgammon as any;
const seats = ['s0', 's1'];

function share(high: BotDifficulty, low: BotDifficulty, games: number, options: object): number {
  let won = 0;
  for (let g = 0; g < games; g++) {
    const rng = createRng(`share:${g}`);
    let s = game.setup({ seats, rng, options });
    while (!game.outcome(s)) {
      const seat = game.activeSeats(s)[0];
      const move = game.computeBotMove(s, seat, rng, seat === seats[g % 2] ? high : low);
      const res = game.applyMove(s, seat, move, rng);
      assert.ok(res.ok, res.error);
      s = res.state;
    }
    if (game.outcome(s).winners[0] === seats[g % 2]) won++;
  }
  return won / games;
}

test('each level beats the one below at least 60% of the time, in single games and in matches with the cube', () => {
  for (const [high, low, games] of [['normal', 'easy', 200], ['hard', 'normal', 200]] as const)
    for (const options of [{}, { length: 'to3', cube: true }]) {
      const won = share(high, low, options.length ? games / 2 : games, options);
      console.log(`${high} beats ${low} ${(won * 100).toFixed(1)}% ${options.length ? 'to 3 with the cube' : 'in single games'}`);
      assert.ok(won >= 0.6);
    }
});

const at = (me: string, them: string): Position => {
  const men = (text: string) => {
    const out = Array<number>(26).fill(0);
    for (const one of text.split(' ')) out[Number(one.split(':')[0])] = Number(one.split(':')[1]);
    out[0] = 15 - out.reduce((a, b) => a + b);
    return out;
  };
  return read(men(me), men(them));
};
const rng = createRng('bot');
const START = '24:2 13:5 8:3 6:5';

test('hard opens as good players do', () => {
  const plays = (a: number, b: number) => chooseTurn(at(START, START), [a, b], rng, 'hard').map((s) => s.join('/')).sort().join(' ');
  assert.equal(plays(3, 1), '6/5 8/5');
  assert.equal(plays(4, 2), '6/4 8/4');
  assert.equal(plays(6, 1), '13/7 8/7');
});

test('hard doubles when it is well ahead, and takes a double only with a fair chance', () => {
  const single = { value: 1, away: null };
  const [ahead, far] = ['8:2 7:2 6:4 5:3 4:2 3:2', '13:3 8:4 7:2 6:4 5:2'];
  assert.equal(wantsToDouble(at(START, START), single, rng, 'hard'), false);
  assert.equal(wantsToDouble(at(ahead, far), single, rng, 'hard'), true);
  assert.equal(wantsToTake(at(far, ahead), single, rng, 'hard'), false);
  assert.equal(wantsToTake(at(START, START), single, rng, 'hard'), true);
  // Dropping would lose the match, so any chance is worth taking.
  assert.equal(wantsToTake(at(far, ahead), { value: 1, away: [4, 1] }, rng, 'hard'), true);
});
