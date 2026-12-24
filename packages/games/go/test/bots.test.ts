// The Go bots play legal, finished games at every size, and each level is worth choosing at 9×9. scripts/bot-levels.ts plays the longer run
// and scripts/go-strength.ts measures them against GNU Go.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRng, type BotDifficulty } from '@boardgamecommons/core';
import { at, go, seats } from './board.ts';

/** One bot game to its end. */
function game(options: Record<string, string>, levels: [BotDifficulty, BotDifficulty], seed: string) {
  const rng = createRng(seed);
  let s = go.setup({ seats, rng, options });
  for (let k = 0; !go.outcome(s); k++) {
    assert.ok(k < 1500, 'it ends');
    const seat = go.activeSeats(s)[0];
    const move = go.computeBotMove(s, seat, rng, levels[seats.indexOf(seat)]);
    const res = go.applyMove(s, seat, move, rng);
    assert.ok(res.ok, `${JSON.stringify(move)}: ${res.ok ? '' : res.error}`);
    s = res.state;
  }
  return s;
}

test('bots finish a game at every size, and settle the dead between them', () => {
  for (const size of ['small', 'medium', 'full']) {
    const s = game({ size, handicap: size === 'full' ? 'stones4' : 'none', komi: 'usual' }, ['normal', 'easy'], `size:${size}`);
    assert.equal(s.agreed.length, 2, `${size}: ended by agreement`);
  }
});

test('each level beats the one below more often than not', () => {
  for (const [high, low, games] of [['normal', 'easy', 60], ['hard', 'normal', 60]] as const) {
    let won = 0;
    for (let g = 0; g < games; g++) {
      const s = game({ size: 'small', handicap: 'none', komi: 'usual' }, g % 2 ? [low, high] : [high, low], `share:${g}`);
      if (go.outcome(s)!.winners[0] === seats[g % 2]) won++;
    }
    console.log(`${high} beats ${low} ${((won / games) * 100).toFixed(1)}%`);
    assert.ok(won / games > 0.5, `${high} won ${won} of ${games} against ${low}`);
  }
});

test('hard takes a chain that decides the game', () => {
  const s = at(`.........
                ..XXXX...
                .XOOOOX..
                .XOOOOX..
                ..XXX....
                .........
                ..OOO.O..
                .........
                .........`);
  assert.deepEqual(go.computeBotMove(s, 's0', createRng('take'), 'hard'), { kind: 'place', x: 5, y: 4 });
});
