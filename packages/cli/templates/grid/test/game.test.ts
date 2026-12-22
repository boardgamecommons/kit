// Example rules tests: run them with `npm test`. The kernel here is the one the host runs, so a match played here plays the same way at a table.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { admit, describeProblem, hostOf } from '@boardgamecommons/core';
import game, { beamOf, litBy, play, type Lamp } from '../src/index.ts';

const lamp = (id: string, seat: string, x: number, y: number, face: number): Lamp => ({ id, seat, x, y, face });

test('the game passes admission: no leaks, and each match replays the same', async () => {
  const { problems } = await admit(hostOf(game), ['s0', 's1'], { matches: 3 });
  // Each problem names a seed: `npx bgc fuzz . --seed <n>` plays that match again.
  assert.deepEqual(problems.map(describeProblem), []);
});

test('a beam stops at a pillar, and on the first lamp it meets', () => {
  assert.deepEqual(beamOf([], lamp('a', 's0', 3, 6, 0)).squares, [], 'the pillar on 3,5 is right in front');
  const lamps = [lamp('a', 's0', 0, 6, 0), lamp('b', 's1', 0, 3, 2), lamp('c', 's1', 0, 0, 2)];
  assert.deepEqual(beamOf(lamps, lamps[0]), { lamp: 'a', seat: 's0', squares: ['0,5', '0,4', '0,3'], hits: 'b' });
});

test('one beam catches a lamp and a second puts it out', () => {
  const lamps = [lamp('a', 's0', 0, 6, 0), lamp('b', 's0', 4, 4, 1), lamp('c', 's1', 0, 2, 1)];
  assert.equal(litBy(lamps).c, 1);
  const after = play(lamps, { lamp: 'b', to: '4,2', face: 3 });
  assert.deepEqual(after.out.map((l) => l.id), ['c']);
  assert.equal(after.lamps.length, 2);
});
