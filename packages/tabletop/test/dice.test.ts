import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createRng, frameFor, hostOf, replay, startMatch, stateHash, type Game } from '@boardgamecommons/core';
import { dice, type Dice } from '../src/index.ts';

test('a roll is repeatable from the seed, shows only sides the die has, and leaves its input alone', () => {
  const d = dice.create(5);
  assert.deepEqual(dice.values(d), [0, 0, 0, 0, 0], 'nothing is up before the first roll');
  const a = dice.roll(d, createRng('s'));
  assert.deepEqual(a, dice.roll(d, createRng('s')));
  assert.deepEqual(dice.values(d), [0, 0, 0, 0, 0]);
  assert.equal(dice.total(a), dice.values(a).reduce((x, y) => x + y));
  assert.deepEqual(JSON.parse(JSON.stringify(a)), a);
});

test('every side comes up about as often as the others', () => {
  const rng = createRng('fair');
  for (const sides of [2, 6, 20]) {
    const seen = new Array(sides).fill(0);
    let d = dice.create(1, sides);
    for (let i = 0; i < 6000 * sides; i++) seen[(d = dice.roll(d, rng))[0].value - 1]++;
    for (const [i, n] of seen.entries()) assert.ok(Math.abs(n - 6000) < 400, `side ${i + 1} of ${sides} came up ${n} times in ${6000 * sides}`);
  }
});

test('kept dice stay as they lie; released ones roll again', () => {
  const first = dice.roll(dice.create(4), createRng('a'));
  const kept = dice.keep(first, [0, 2]);
  const again = dice.roll(kept, createRng('b'));
  assert.deepEqual([again[0], again[2]], [kept[0], kept[2]]);
  assert.deepEqual(again.map((d) => d.rolls), [1, 2, 1, 2]);
  assert.deepEqual(dice.release(again, [0]).map((d) => d.kept), [false, false, true, false]);
  assert.deepEqual(dice.release(again).map((d) => d.kept), [false, false, false, false]);
  assert.deepEqual(dice.release(again, []), again, 'naming none releases none');
});

test('a reroll touches only the dice named, and refuses a kept one', () => {
  const first = dice.roll(dice.create(3), createRng('a'));
  const again = dice.reroll(first, [1], createRng('b'));
  assert.deepEqual([again[0], again[2]], [first[0], first[2]]);
  assert.equal(again[1].rolls, 2);
  assert.throws(() => dice.reroll(dice.keep(first, [1]), [1], createRng('b')), /kept/);
  assert.throws(() => dice.reroll(first, [3], createRng('b')), /no die 3/);
  assert.throws(() => dice.keep(dice.create(1), [0]), /rolled before/);
  assert.throws(() => dice.create(1, 1), /2 sides/);
});

/** Roll, then keep dice until you roll again. */
type S = { dice: Dice };
const game: Game<S, any, S> = {
  id: 'keepers', name: 'Keepers', minSeats: 1, maxSeats: 1,
  setup: () => ({ dice: dice.create(5) }),
  activeSeats: () => ['s0'],
  getLegalMoves: (s) => [{ kind: 'roll' }, ...s.dice.flatMap((d, die) => (d.value && !d.kept ? [{ kind: 'keep', die }] : []))],
  applyMove(s, _seat, m, rng) {
    if (m.kind === 'keep') return { ok: true, state: { dice: dice.keep(s.dice, [m.die]) }, events: [] };
    const rolled = dice.roll(s.dice, rng);
    return { ok: true, state: { dice: rolled }, events: [{ type: 'rolled', dice: dice.values(rolled) }], reveal: true };
  },
  projectView: (s) => s,
  computeBotMove: () => ({ kind: 'roll' }),
  handleAbandon: (s) => s,
  outcome: () => null,
};

test('undo takes back a kept die and never a roll, and the log replays to the same dice', async () => {
  const host = hostOf(game as unknown as Game);
  const init = { version: 'keepers@1', seats: ['s0'], bots: [], seed: 'x' };
  let rec = await startMatch(host, init);
  const go = async (move: any) => {
    const r = await act(host, rec, 's0', move);
    assert.ok(r.ok, r.ok ? '' : r.error);
    rec = r.rec;
  };
  await go({ kind: 'move', move: { kind: 'roll' } });
  const rolled = stateHash(rec.state);
  await go({ kind: 'move', move: { kind: 'keep', die: 1 } });
  await go({ kind: 'undo' });
  assert.equal(stateHash(rec.state), rolled);
  assert.equal((await frameFor(host, rec, 's0')).canUndo, false);
  assert.equal((await act(host, rec, 's0', { kind: 'undo' })).ok, false, 'the roll stands');
  await go({ kind: 'move', move: { kind: 'keep', die: 1 } });
  await go({ kind: 'move', move: { kind: 'roll' } });
  assert.equal((await replay(host, init, rec.log)).hash, stateHash(rec.state));
});
