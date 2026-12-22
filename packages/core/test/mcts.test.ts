import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRng, mcts, mctsOptionsForDifficulty, type BotDifficulty, type Game } from '../src/index.ts';

// Take-away: a pile of 7; take 1–3; whoever takes the last stone wins. From 7 the winning move is to take 3 (leaving 4).
type S = { pile: number; turn: string; winner: string | null };
const nim: Game<S, number, S> = {
  id: 'nim',
  name: 'Nim',
  minSeats: 2,
  maxSeats: 2,
  setup: () => ({ pile: 7, turn: 's0', winner: null }),
  activeSeats: (s) => (s.winner ? [] : [s.turn]),
  getLegalMoves: (s) => [1, 2, 3].filter((n) => n <= s.pile),
  applyMove: (s, seat, n) => ({
    ok: true,
    state: { pile: s.pile - n, turn: seat === 's0' ? 's1' : 's0', winner: s.pile === n ? seat : null },
    events: [],
  }),
  projectView: (s) => s,
  computeBotMove: () => 1,
  handleAbandon: (s) => s,
  outcome: (s) => (s.winner ? { winners: [s.winner] } : null),
};

test('mcts finds the winning take-away and is deterministic for an rng', () => {
  const s = nim.setup({ seats: ['s0', 's1'], rng: createRng('x') });
  assert.equal(mcts(nim, s, 's0', createRng('a'), { iterations: 2000 }), 3);
  assert.equal(mcts(nim, s, 's0', createRng('a'), { iterations: 300 }), mcts(nim, s, 's0', createRng('a'), { iterations: 300 }));
});

test('mcts returns the only legal move and throws when there is none', () => {
  assert.equal(mcts(nim, { pile: 1, turn: 's0', winner: null }, 's0', createRng('a'), { iterations: 10 }), 1);
  assert.throws(() => mcts(nim, { pile: 0, turn: 's0', winner: 's1' }, 's0', createRng('a'), { iterations: 10 }));
});

test('mcts plays its own seat in a simultaneous phase, not the first active seat', () => {
  // Both seats choose at once; s1 wins only by choosing "win". s0's only move is "pass".
  type V = { picks: Record<string, string> };
  const legal: Record<string, string[]> = { s0: ['pass'], s1: ['lose', 'win'] };
  const vote: Game<V, string, V> = {
    ...(nim as unknown as Game<V, string, V>),
    setup: () => ({ picks: {} }),
    activeSeats: (s) => ['s0', 's1'].filter((x) => !(x in s.picks)),
    getLegalMoves: (s, seat) => (seat in s.picks ? [] : legal[seat]),
    applyMove: (s, seat, m) => (legal[seat].includes(m) && !(seat in s.picks) ? { ok: true, state: { picks: { ...s.picks, [seat]: m } }, events: [] } : { ok: false, error: 'no' }),
    outcome: (s) => (Object.keys(s.picks).length === 2 ? { winners: [s.picks.s1 === 'win' ? 's1' : 's0'] } : null),
  };
  assert.equal(mcts(vote, { picks: {} }, 's1', createRng('a'), { iterations: 200 }), 'win');
});

test('mcts skips active seats with no legal moves during playouts and tree expansion', () => {
  // Both s0 and s1 are active in both steps, but s0 has no legal moves.
  // s1 chooses 'win' or 'lose' in step 0, then confirms in step 1 to end the game.
  type P = { step: number; choice: string | null };
  const phase: Game<P, string, P> = {
    ...(nim as unknown as Game<P, string, P>),
    setup: () => ({ step: 0, choice: null }),
    activeSeats: (s) => (s.step >= 2 ? [] : ['s0', 's1']),
    getLegalMoves: (s, seat) => {
      if (seat !== 's1' || s.step >= 2) return [];
      return s.step === 0 ? ['lose', 'win'] : ['confirm'];
    },
    applyMove: (s, seat, m) => {
      if (seat !== 's1' || s.step >= 2) return { ok: false, error: 'no' };
      if (s.step === 0 && (m === 'lose' || m === 'win')) return { ok: true, state: { step: 1, choice: m }, events: [] };
      if (s.step === 1 && m === 'confirm') return { ok: true, state: { step: 2, choice: s.choice }, events: [] };
      return { ok: false, error: 'no' };
    },
    outcome: (s) => (s.step >= 2 ? { winners: [s.choice === 'win' ? 's1' : 's0'] } : null),
  };

  for (let i = 0; i < 20; i++) {
    assert.equal(mcts(phase, { step: 0, choice: null }, 's1', createRng(`seed-${i}`), { iterations: 200 }), 'win');
  }
});

test('mcts handles non-terminal states where no active seat has legal moves without throwing', () => {
  type Stuck = { moved: boolean };
  const stuck: Game<Stuck, string, Stuck> = {
    ...(nim as unknown as Game<Stuck, string, Stuck>),
    setup: () => ({ moved: false }),
    activeSeats: () => ['s0', 's1'],
    getLegalMoves: (s, seat) => (!s.moved && seat === 's1' ? ['a', 'b'] : []),
    applyMove: (s, seat, m) => (!s.moved && seat === 's1' && (m === 'a' || m === 'b') ? { ok: true, state: { moved: true }, events: [] } : { ok: false, error: 'no' }),
    outcome: () => null,
  };
  const move = mcts(stuck, { moved: false }, 's1', createRng('stuck-seed'), { iterations: 50 });
  assert.ok(move === 'a' || move === 'b');
});

test('mcts performs single-pass legal move lookup per playout step and stays deterministic', () => {
  let legalCalls = 0;
  let applyCalls = 0;
  const countedNim: Game<S, number, S> = {
    ...nim,
    getLegalMoves: (s, seat) => {
      legalCalls++;
      return nim.getLegalMoves(s, seat);
    },
    applyMove: (s, seat, move, rng) => {
      applyCalls++;
      return nim.applyMove(s, seat, move, rng);
    },
  };

  const s = { pile: 15, turn: 's0', winner: null };
  const moveA = mcts(countedNim, s, 's0', createRng('single-pass-seed'), { iterations: 100 });
  assert.ok(applyCalls > 100, `expected >100 applyMove calls, got ${applyCalls}`);
  // Single-pass lookup: 1 root lookup + at most 1 lookup per applyMove (node expansion or playout step).
  assert.ok(legalCalls <= applyCalls + 1, `expected single-pass getLegalMoves (${legalCalls}) <= applyMove + 1 (${applyCalls + 1})`);

  // Identical moves for fixed RNG seeds
  const moveB = mcts(nim, s, 's0', createRng('single-pass-seed'), { iterations: 100 });
  assert.equal(moveA, moveB);
  for (const seed of ['det-1', 'det-2', 'det-3']) {
    const first = mcts(nim, s, 's0', createRng(seed), { iterations: 80 });
    const second = mcts(nim, s, 's0', createRng(seed), { iterations: 80 });
    assert.equal(first, second);
  }
});

test('mctsOptionsForDifficulty maps tiers to bounded iteration budgets and deterministic exploration noise', () => {
  const easy = mctsOptionsForDifficulty('easy', { baseIterations: 100, maxIterations: 220 });
  const normal = mctsOptionsForDifficulty('normal', { baseIterations: 100, maxIterations: 220 });
  const hard = mctsOptionsForDifficulty('hard', { baseIterations: 100, maxIterations: 220 });

  assert.ok(easy.iterations < normal.iterations, 'easy uses fewer iterations than normal');
  assert.equal(normal.iterations, 100);
  assert.equal(hard.iterations, 200);
  assert.ok(hard.iterations <= 220, 'hard stays within maxIterations');
  assert.ok((easy.randomMoveChance ?? 0) > 0, 'easy introduces controlled exploration noise');
  assert.equal(normal.randomMoveChance ?? 0, 0);
  assert.equal(hard.randomMoveChance ?? 0, 0);

  // Respects tighter maxIterations cap
  const capped = mctsOptionsForDifficulty('hard', { baseIterations: 100, maxIterations: 150 });
  assert.equal(capped.iterations, 150);
  assert.equal(mctsOptionsForDifficulty('normal', { baseIterations: 100, maxIterations: 40 }).iterations, 40, 'the cap also holds below the base');

  const s = nim.setup({ seats: ['s0', 's1'], rng: createRng('x') });
  const legal = nim.getLegalMoves(s, 's0');
  for (const tier of ['easy', 'normal', 'hard'] as BotDifficulty[]) {
    const opts = mctsOptionsForDifficulty(tier, { baseIterations: 120 });
    const m1 = mcts(nim, s, 's0', createRng(`tier:${tier}`), opts);
    const m2 = mcts(nim, s, 's0', createRng(`tier:${tier}`), opts);
    assert.ok(legal.includes(m1), `${tier} move is legal`);
    assert.equal(m1, m2, `${tier} move is deterministic for rng seed`);
  }
});
