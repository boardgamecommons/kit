// Other players see where a finger points on the table. This presses on everything, all through a game.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { touched } from '../../../presentation/test/touched.ts';
import { loadUi } from './load-model.ts';
import game from '../src/index.ts';

const [{ model }, { touch }] = await Promise.all(['model', 'touch'].map((f) => loadUi(join(import.meta.dirname, `../ui/${f}.ts`))));

test('No empty hex is ever shared by touching it, on either turn', async () => {
  const { told, looked, shared, unread } = await touched({ game, players: 2, seed: 'touch-1', model, touch, secret: (i) => i.id.startsWith('cell:') && !i.owner && i.owner !== 0, moves: 40 });
  assert.deepEqual(told.slice(0, 5), []);
  assert.deepEqual([...unread], [], 'a room passes on every name');
  assert.ok(looked > 1000, `only ${looked} things pressed`);
  assert.deepEqual([...shared].sort(), ['seat', 'stone']);
});
