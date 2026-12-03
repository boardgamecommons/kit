// An example rules test: run it with `npm test`. The kernel here is the one the host runs, so a match played
// here plays the same way at a table. Add a test like the second one for each rule you write.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, admit, describeProblem, hostOf, replay, startMatch, stateHash } from '@boardgamecommons/core';
import game from '../src/index.ts';

const host = hostOf(game);
const seats = ['s0', 's1'];

test('the game passes admission: no leaks, and each match replays the same', async () => {
  const { problems } = await admit(host, seats, { matches: 3 });
  // Each problem names a seed: `npx bgc fuzz . --seed <n>` plays that match again.
  assert.deepEqual(problems.map(describeProblem), []);
});

test('a played card scores and leaves the hand, and the log replays to the same state', async () => {
  const rec = await startMatch(host, { version: 'test', seats, bots: [], seed: 'any seed' });
  const { legalMoves } = await host.view(rec.state, 's0');
  const move = legalMoves[0] as { card: string };
  const res = await act(host, rec, 's0', { kind: 'move', move });
  assert.ok(res.ok, res.ok ? '' : res.error);
  const after = res.rec.state as { hands: Record<string, string[]>; scores: Record<string, number> };
  assert.ok(!after.hands.s0.includes(move.card), 'the card left the hand');
  assert.ok(after.scores.s0 > 0, 'the card scored');
  assert.equal((await replay(host, res.rec, res.rec.log)).hash, stateHash(res.rec.state));
});
