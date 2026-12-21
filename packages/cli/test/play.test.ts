import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hostOf, stateHash, type Game, type GameHost } from '@boardgamecommons/core';
import { sim } from '../src/play.ts';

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
