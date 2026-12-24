// What the bots are for: they fill a seat, whichever job it has, without reading minds.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRng, type Rng } from '@boardgamecommons/core';
import { likeness } from '../src/bot.ts';
import game, { type Move, type State } from '../src/index.ts';
import { WORDS, wordAt } from '../src/words.ts';

test('every word has a meaning in both spellings, and near words are nearer than far ones', () => {
  WORDS.forEach((_, i) => {
    for (const s of ['au', 'us'] as const) assert.ok(Number.isFinite(likeness(wordAt(i, s), 'apple')));
    assert.equal(likeness(wordAt(i, 'au'), 'moon'), likeness(wordAt(i, 'us'), 'moon'));
  });
  for (const [a, near, far] of [['guitar', 'violin', 'potato'], ['doctor', 'hospital', 'kite'], ['snow', 'winter', 'piano'], ['pizza', 'cheese', 'justice']]) assert.ok(likeness(a, near) > likeness(a, far) + 1, `${a}: ${near} over ${far}`);
});

/** How often a team finds its secret, by who weighs. */
function found(weigh: (st: State, seat: string, rng: Rng) => Move): number {
  let [hits, all] = [0, 0];
  for (let k = 0; k < 120; k++) {
    const rng = createRng(`bots-${k}`);
    let st = game.setup({ seats: ['s0', 's1', 's2', 's3', 's4', 's5'], rng, options: { words: 'mixed', spelling: 'au' } });
    while (!game.outcome(st) && st.round <= 6) {
      const seat = game.activeSeats(st)[0];
      const res = game.applyMove(st, seat, st.phase === 'weigh' ? weigh(st, seat, rng) : game.computeBotMove(st, seat, rng), rng);
      assert.ok(res.ok);
      if (res.state.round !== st.round || res.state.phase === 'over')
        for (const r of Object.values(res.state.last!)) if (r.word) (all++, (hits += Number(r.right)));
      st = res.state;
    }
  }
  return hits / all;
}

test('a bot’s weighing helps, and does not always give the word away', () => {
  const careful = found((st, seat, rng) => game.computeBotMove(st, seat, rng));
  const blind = found((st, seat, rng) => { const legal = game.getLegalMoves(st, seat); return legal[rng.int(legal.length)]; });
  assert.ok(careful > blind + 0.2, `bots find ${careful.toFixed(2)}, and ${blind.toFixed(2)} from weighings made at random`);
  assert.ok(careful < 0.95, `bots find ${careful.toFixed(2)}`);
});

test('a bot chooses from its own view: what it can’t see changes nothing', () => {
  for (let k = 0; k < 30; k++) {
    let st = game.setup({ seats: ['s0', 's1', 's2', 's3'], rng: createRng(`view-${k}`), options: { words: 'mixed', spelling: 'au' } });
    for (let n = 0; n < 6; n++) {
      const seat = game.activeSeats(st)[0];
      const team = st.teams[seat];
      const weigher = st.sides[team].weigher === seat;
      const rival = team === 'Brass' ? 'Slate' : 'Brass';
      const hidden: State = { ...st, pile: [...st.pile].reverse(), trays: { ...st.trays, [rival]: [] }, marks: { [rival]: `${rival}:x`, [team]: weigher ? st.marks[team] : `${team}:y` } };
      const move = game.computeBotMove(st, seat, createRng('same'));
      assert.deepEqual(game.computeBotMove(hidden, seat, createRng('same')), move);
      const res = game.applyMove(st, seat, move, createRng(`${n}`));
      assert.ok(res.ok);
      st = res.state;
    }
  }
});
