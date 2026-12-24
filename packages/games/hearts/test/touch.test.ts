// Other players see where a finger points on the table. This presses on everything, all through a game.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { frameFor, hostOf, startMatch, type Game } from '@boardgamecommons/core';
import { startsAt } from '../../../presentation/src/hands/touch.ts';
import { touched } from '../../../presentation/test/touched.ts';
import { loadUi } from '../../hex/test/load-model.ts';
import game from '../src/index.ts';

const [{ model }, { touch }] = await Promise.all(['model', 'touch'].map((f) => loadUi(join(import.meta.dirname, `../ui/${f}.ts`))));

test('No card in a Hearts hand, and no card chosen to pass or play, is ever shared by touching it', async () => {
  const { told, looked, shared, unread } = await touched({ game, players: 4, seed: 'touch-1', model, touch, secret: (i) => i.id.startsWith('hand:'), moves: 70 });
  assert.deepEqual(told.slice(0, 5), []);
  assert.deepEqual([...unread], [], 'a room passes on every name');
  assert.ok(looked > 1000, `only ${looked} things pressed`);
  assert.deepEqual([...shared].sort(), ['seat', 'taken', 'trick']);
});

test('The bare cloth can be knocked on while a card may be dragged there', async () => {
  const host = hostOf(game as unknown as Game);
  const seats = ['s0', 's1', 's2', 's3'];
  const frame = await frameFor(host, await startMatch(host, { version: 'test', seats, bots: [], seed: 'touch-1' }), 's0');
  for (const narrow of [false, true]) {
    const scene = model({ t: 'frame', frame, pending: null }, narrow, null);
    assert.ok(scene.items.some((i: { id: string }) => i.id === 'table'), 'the cloth takes a card');
    const { top, ...rest } = touch(scene, frame);
    const open = [-0.5, -0.25, 0, 0.25, 0.5].filter((u) => startsAt({ top, ...rest }, 's0', top.x + top.rx * u, top.y) === 'tap');
    assert.ok(open.length > 0, `nowhere to knock${narrow ? ' on a phone' : ''}`);
  }
});
