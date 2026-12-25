// `ponder` on a small game anyone can work out: Nim, where the players take one to three from one pile, and whoever can't take loses. Shogi's own
// tests try it on a real board.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRng } from '@boardgamecommons/core';
import { ponder, type Ground, type PonderOptions } from '../src/ponder.ts';

function pile(left: number): Ground & { left(): number } {
  const taken: number[] = [];
  let turn = 0;
  return {
    left: () => left,
    key: () => (left * 2 + turn + 1) * 0x200000,
    moves: (loud) => (loud ? [] : [1, 2, 3]),
    play(m) {
      if (m > left) return false;
      (left -= m), taken.push(m), (turn ^= 1);
      return true;
    },
    back: () => void ((left += taken.pop()!), (turn ^= 1)),
    check: () => false,
    weigh: () => 0,
    gain: () => 0,
    risk: () => 0,
    habit: (m) => m,
  };
}
const legal = (n: number) => [1, 2, 3].filter((m) => m <= n);
const options = (more: Partial<PonderOptions> = {}): PonderOptions => ({ budget: 200_000, rng: createRng('nim'), ...more });

test('it finds the winning move, leaves the board as it was, and stops once it is sure', () => {
  for (let n = 1; n <= 14; n++) {
    const g = pile(n);
    const answer = ponder(g, legal(n), options())!;
    assert.equal(g.left(), n);
    if (n % 4) assert.deepEqual([answer.move, answer.value > 0], [n % 4, true], `${n} in the pile`);
    else assert.ok(answer.value < 0, `${n} in the pile is lost`);
  }
  assert.equal(ponder(pile(0), [], options()), undefined);
});

test('work is counted, so the same seed gives the same answer, and more of it looks further', () => {
  const ask = (budget: number, ahead?: number) => ponder(pile(60), legal(60), options({ budget, ahead }))!;
  assert.deepEqual(ask(3000), ask(3000));
  assert.ok(ask(8000).deep > ask(800).deep);
  assert.equal(ask(20_000, 2).deep, 2);
  assert.ok(legal(60).includes(ask(1).move), 'with hardly any it still plays something allowed');
});

// Two players step a counter round a ring for ever.
function ring(at: number, checked: (at: number, turn: number) => boolean): Ground {
  const path: number[] = [];
  let turn = 0;
  const check = () => checked(at, turn);
  const step = (m: number) => (at + (m === 1 ? 1 : 3)) % 4;
  return {
    key: () => (at * 2 + turn + 1) * 0x200000,
    moves: (loud) => (loud && !check() ? [] : [1, 2]),
    play: (m) => (path.push(at), (at = step(m)), (turn ^= 1), true),
    back: () => void ((at = path.pop()!), (turn ^= 1)),
    check,
    weigh: () => 50,
    gain: () => 0,
    risk: () => 0,
    habit: (m) => m,
  };
}
test('going back to a position is a draw, or a loss for whoever gave check all the way', () => {
  // Twice round already, so either step leads to a position that has been before.
  const ask = (checked: boolean, perpetualLoses: boolean) => {
    const inCheck = (_: number, turn: number) => checked && turn === 1;
    const past = Array.from({ length: 9 }, (_, i) => ({ key: ring(i % 4, inCheck).key() + (i % 2) * 0x200000, check: checked && i % 2 === 1 }));
    return ponder(ring(0, inCheck), [1, 2], options({ past, perpetualLoses }))!.value;
  };
  assert.ok(ask(false, true) === 0 && ask(true, false) === 0);
  assert.ok(ask(true, true) < -20_000, 'the first player gave every check');
});
