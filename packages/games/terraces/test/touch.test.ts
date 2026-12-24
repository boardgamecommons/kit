// Other players see where a finger points on the table. This presses on everything, all through a game.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { touched } from '../../../presentation/test/touched.ts';
import { loadUi } from '../../hex/test/load-model.ts';
import game from '../src/index.ts';

const [{ model }, { touch }] = await Promise.all(['model', 'touch'].map((f) => loadUi(join(import.meta.dirname, `../ui/${f}.ts`))));

test('No tile in a Terraces rack, and no square it could go on, is ever shared by touching it', async () => {
  const { told, looked, shared, unread } = await touched({ game, players: 3, seed: 'touch-1', model, touch, secret: (i) => i.id.startsWith('tile:') || (i.kind === 'cell' && !i.taken), moves: 60 });
  assert.deepEqual(told.slice(0, 5), []);
  assert.deepEqual([...unread], [], 'a room passes on every name');
  assert.ok(looked > 1000, `only ${looked} things pressed`);
  assert.deepEqual([...shared].sort(), ['bag', 'seat', 'tile']);
});
