import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hostOf, stateHash, type Game, type GameHost } from '@boardgamecommons/core';
import { bots, sim } from '../src/play.ts';

type S = { turn: number; seats: string[]; points: Record<string, number> };
const race: Game<S, { kind: 'step' }, any> = {
  id: 'cli-race',
  name: 'CLI Race',
  minSeats: 2,
  maxSeats: 2,
  setup: ({ seats }) => ({ turn: 0, seats: [...seats], points: { s0: 0, s1: 0 } }),
  activeSeats: (s) => (Object.values(s.points).some((p) => p >= 4) ? [] : [s.seats[s.turn % 2]]),
  getLegalMoves: () => [{ kind: 'step' }],
  applyMove: (s, seat) => ({ ok: true, state: { ...s, turn: s.turn + 1, points: { ...s.points, [seat]: s.points[seat] + 1 } }, events: [{ type: 'step', seat }] }),
  projectView: (s) => s,
  computeBotMove: () => ({ kind: 'step' }),
  handleAbandon: (s) => s,
  outcome: (s) => (Object.values(s.points).some((p) => p >= 4) ? { winners: Object.keys(s.points).filter((k) => s.points[k] >= 4) } : null),
};

test('CLI sim makes zero same-state duplicate host.status or host.view calls', async () => {
  const base = hostOf(race as unknown as Game);
  const seenStatus = new Set<string>();
  const seenView = new Set<string>();
  let statusDups = 0;
  let viewDups = 0;
  const host: GameHost = {
    ...base,
    status(state) {
      const h = stateHash(state);
      if (seenStatus.has(h)) statusDups++;
      else seenStatus.add(h);
      return base.status(state);
    },
    view(state, seat) {
      const k = `${stateHash(state)}:${seat ?? 'null'}`;
      if (seenView.has(k)) viewDups++;
      else seenView.add(k);
      return base.view(state, seat);
    },
  };
  const result = await sim(race as unknown as Game, 'cli-sim-seed', 2, host);
  const baseline = await sim(race as unknown as Game, 'cli-sim-seed', 2);
  assert.equal(result.hash, baseline.hash);
  assert.equal(result.moves, baseline.moves);
  assert.equal(statusDups, 0);
  assert.equal(viewDups, 0);
});

test('playMatch invokes game.getLegalMoves once per move before act across sim and bots', async () => {
  let legalCalls = 0;
  let applyCalls = 0;
  const tracked: Game<S, { kind: 'step' }, any> = {
    ...race,
    getLegalMoves(state, seat) {
      legalCalls++;
      return race.getLegalMoves(state, seat);
    },
    applyMove(state, seat, move, rng) {
      applyCalls++;
      return race.applyMove(state, seat, move, rng);
    },
  };

  // sim: 1 pre-act lookup in playMatch + 1 legality check inside callGame('apply') = 2 calls per move.
  const simRes = await sim(tracked as unknown as Game, 'cli-legal-reuse-seed', 2);
  assert.equal(simRes.moves, applyCalls);
  assert.equal(legalCalls, applyCalls * 2, 'sim must call getLegalMoves once before act and once inside apply');

  // bots (random): 1 pre-act lookup in playMatch + 1 legality check inside callGame('apply') = 2 calls per move.
  legalCalls = 0;
  applyCalls = 0;
  const botRes = await bots(tracked as unknown as Game, 3, 'random', 2);
  assert.equal(botRes.result.completed, 3);
  assert.equal(botRes.result.deadlocks, 0);
  assert.equal(legalCalls, applyCalls * 2, 'random bots must call getLegalMoves once before act and once inside apply');

  // Multi-active-seat fallback: first active seat has no legal moves, second has 1; no duplicate lookup for the chosen seat.
  let multiLegalCalls = 0;
  let multiApplyCalls = 0;
  const multiSeat: Game<S, { kind: 'step' }, any> = {
    ...race,
    activeSeats: (s) => (Object.values(s.points).some((p) => p >= 2) ? [] : ['s0', 's1']),
    outcome: (s) => (Object.values(s.points).some((p) => p >= 2) ? { winners: Object.keys(s.points).filter((k) => s.points[k] >= 2) } : null),
    getLegalMoves(_s, seat) {
      multiLegalCalls++;
      return seat === 's1' ? [{ kind: 'step' }] : [];
    },
    applyMove(s, seat, move, rng) {
      multiApplyCalls++;
      return race.applyMove(s, seat, move, rng);
    },
  };
  const multiRes = await bots(multiSeat as unknown as Game, 1, 'random', 2);
  assert.equal(multiRes.result.completed, 1);
  // Per move: 1 call for s0 (empty) + 1 call for s1 (reused for pick) + 1 call inside callGame('apply') = 3 calls per move.
  assert.equal(multiLegalCalls, multiApplyCalls * 3);
});
