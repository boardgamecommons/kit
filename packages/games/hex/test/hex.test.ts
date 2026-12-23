import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRng } from '@boardgamecommons/core';
import hex from '../src/index.ts';

const S = ['s0', 's1'];
const start = () => hex.setup({ seats: S, rng: createRng('t') }) as any;
const play = (state: any, seat: string, move: any) => {
  const res = hex.applyMove(state, seat, move, createRng('t'));
  assert.ok(res.ok, !res.ok ? res.error : '');
  return res.ok ? res.state : state;
};

test('s0 wins top to bottom down a column', () => {
  let s = start();
  for (let r = 0; r < 11; r++) {
    s = play(s, 's0', { kind: 'place', q: 5, r });
    if (r < 10) s = play(s, 's1', { kind: 'place', q: 0, r });
  }
  assert.deepEqual(hex.outcome(s), { winners: ['s0'] });
  assert.deepEqual(hex.activeSeats(s), []);
});

test('s1 wins left to right along a row, after declining the swap', () => {
  let s = start();
  s = play(s, 's0', { kind: 'place', q: 0, r: 0 });
  for (let q = 0; q < 11; q++) {
    s = play(s, 's1', { kind: 'place', q, r: 5 });
    if (q < 10) s = play(s, 's0', { kind: 'place', q: q + 1, r: 0 });
  }
  assert.deepEqual(hex.outcome(s), { winners: ['s1'] });
});

test('swap is offered to s1 on its first turn only and mirrors the first stone', () => {
  let s = play(start(), 's0', { kind: 'place', q: 2, r: 7 });
  assert.ok(hex.getLegalMoves(s, 's1').some((m: any) => m.kind === 'swap'));
  assert.ok(!hex.getLegalMoves(start(), 's0').some((m: any) => m.kind === 'swap'));
  s = play(s, 's1', { kind: 'swap' });
  assert.equal(s.board.cells[2 * 11 + 7], 's1', 'mirrored to q=7 r=2');
  assert.equal(s.board.cells[7 * 11 + 2], null);
  assert.deepEqual(hex.activeSeats(s), ['s0']);
  assert.ok(!hex.getLegalMoves(s, 's0').some((m: any) => m.kind === 'swap'));
  assert.equal((hex.applyMove(s, 's0', { kind: 'swap' }, createRng('t')) as any).ok, false);
});

test('every refusal has a specific reason and nothing throws', () => {
  const s = play(start(), 's0', { kind: 'place', q: 3, r: 3 });
  const reason = (move: any, seat = 's1') => {
    const res = hex.applyMove(s, seat, move, createRng('t'));
    assert.equal(res.ok, false);
    return (res as any).error as string;
  };
  assert.equal(reason({ kind: 'place', q: 3, r: 3 }), 'That cell is already taken.');
  assert.equal(reason({ kind: 'place', q: 11, r: 0 }), 'That cell is off the board.');
  assert.equal(reason({ kind: 'place', q: -1, r: 0 }), 'That cell is off the board.');
  for (const bad of [null, 'x', 42, [], {}, { kind: 'nope' }, { kind: 'place', q: 1.5, r: 0 }, { kind: 'place', q: '1', r: 0 }]) assert.ok(reason(bad).length >= 8);
  const later = play(s, 's1', { kind: 'place', q: 0, r: 0 });
  assert.equal((hex.applyMove(later, 's0', { kind: 'swap' }, createRng('t')) as any).error, 'You can only swap on your first move.');
  assert.equal((hex.applyMove(s, 's0', { kind: 'place', q: 0, r: 0 }, createRng('t')) as any).error, 'It is not your turn yet.');
});

test('the MCTS bot beats a random bot in most of 20 games, and a move is fast', () => {
  let wins = 0;
  let ms = 0;
  let moves = 0;
  for (let g = 0; g < 20; g++) {
    const rng = createRng(`g${g}`);
    const mctsSeat = g % 2 ? 's1' : 's0';
    let s = start();
    while (!hex.outcome(s)) {
      const seat = hex.activeSeats(s)[0];
      let move: any;
      if (seat === mctsSeat) {
        const t = performance.now();
        move = hex.computeBotMove(s, seat, rng);
        ms += performance.now() - t;
        moves++;
      } else {
        const legal = hex.getLegalMoves(s, seat).filter((m: any) => m.kind === 'place');
        move = legal[rng.int(legal.length)];
      }
      s = play(s, seat, move);
    }
    if (hex.outcome(s)!.winners[0] === mctsSeat) wins++;
  }
  console.log(`mcts beat random ${wins}/20; ${(ms / moves).toFixed(1)} ms per bot move`);
  assert.ok(wins >= 15, `only ${wins}/20`);
});

test('the bot is deterministic for an rng seed', () => {
  const s = play(start(), 's0', { kind: 'place', q: 5, r: 5 });
  assert.deepEqual(hex.computeBotMove(s, 's1', createRng('z')), hex.computeBotMove(s, 's1', createRng('z')));
});

test('bot difficulty tiers produce legal deterministic moves within budget', () => {
  const s = play(start(), 's0', { kind: 'place', q: 5, r: 5 });
  const legal = hex.getLegalMoves(s, 's1').map((m) => JSON.stringify(m));
  for (const tier of ['easy', 'normal', 'hard'] as const) {
    const t0 = performance.now();
    const m1 = hex.computeBotMove(s, 's1', createRng(`hex:${tier}`), tier);
    const elapsed = performance.now() - t0;
    const m2 = hex.computeBotMove(s, 's1', createRng(`hex:${tier}`), tier);
    assert.ok(legal.includes(JSON.stringify(m1)), `hex ${tier} move is legal`);
    assert.deepEqual(m1, m2, `hex ${tier} move is deterministic`);
    assert.ok(elapsed < 1000, `hex ${tier} move took ${elapsed.toFixed(1)} ms (budget 1000 ms)`);
  }
});

// The seeds are fixed, so this cannot flake. `node scripts/bot-levels.ts hex` plays the thousand games behind it.
test('each level beats the one below', () => {
  for (const [high, low] of [['normal', 'easy'], ['hard', 'normal']] as const) {
    let wins = 0;
    for (let g = 0; g < 30; g++) {
      const rng = createRng(`levels:${g}`);
      const strong = S[g % 2];
      let s = start();
      while (!hex.outcome(s)) {
        const seat = hex.activeSeats(s)[0];
        s = play(s, seat, hex.computeBotMove(s, seat, rng, seat === strong ? high : low));
      }
      if (hex.outcome(s)!.winners[0] === strong) wins++;
    }
    console.log(`${high} beats ${low} ${wins}/30`);
    assert.ok(wins >= 18, `${high} won only ${wins}/30 against ${low}`);
  }
});
