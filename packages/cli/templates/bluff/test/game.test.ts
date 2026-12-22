// Example rules tests: run them with `npm test`. The kernel here is the one the host runs, so a match played here plays the same way at a table.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, admit, describeProblem, hostOf, startMatch } from '@boardgamecommons/core';
import game, { winner } from '../src/index.ts';

const host = hostOf(game);

test('the game passes admission: no leaks, and each match replays the same', async () => {
  for (const seats of [['s0', 's1'], ['s0', 's1', 's2', 's3']]) {
    const { problems } = await admit(host, seats, { matches: 3 });
    // Each problem names a seed: `npx bgc fuzz . --seed <n>` plays that match again.
    assert.deepEqual(problems.map(describeProblem), []);
  }
});

test('the highest card alone wins; crews that tie cancel out', () => {
  assert.equal(winner([{ seat: 'a', card: 'a-3' }, { seat: 'b', card: 'b-5' }]), 'b');
  assert.equal(winner([{ seat: 'a', card: 'a-5' }, { seat: 'b', card: 'b-5' }, { seat: 'c', card: 'c-1' }]), 'c');
  assert.equal(winner([{ seat: 'a', card: 'a-5' }, { seat: 'b', card: 'b-5' }]), null);
});

test('a choice stays secret until everyone has made one', async () => {
  let rec = await startMatch(host, { version: 'test', seats: ['s0', 's1'], bots: [], seed: 'any seed' });
  const first = await act(host, rec, 's0', { kind: 'move', move: { card: 's0-4', wreck: 1 } });
  assert.ok(first.ok, first.ok ? '' : first.error);
  rec = first.rec;
  const { view } = await host.view(rec.state, 's1');
  assert.deepEqual((view as { ready: string[] }).ready, ['s0']);
  assert.ok(!JSON.stringify(view).includes('s0-4'));
  const second = await act(host, rec, 's1', { kind: 'move', move: { card: 's1-2', wreck: 1 } });
  assert.ok(second.ok, second.ok ? '' : second.error);
  const after = second.rec.state as { round: number; last: { seat: string; won: number }[] };
  assert.equal(after.round, 1);
  assert.ok(after.last.find((p) => p.seat === 's0')!.won > 0);
});
