// bgc plays every pair of a game's options, and --option fixes them (issue 116).
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Game } from '@boardgamecommons/core';
import { cli, jsonOut } from '../../../checks/lib.ts';
import { bots } from '../src/play.ts';
import { loadGame } from '../src/load.ts';

const dir = join(import.meta.dirname, 'fixtures/options');

test('fuzz finds a leak that needs two options together, says which, and plays it again from its seed', async () => {
  const run = await cli(['fuzz', dir, '--seeds', '1']);
  assert.equal(run.code, 1, run.stderr);
  const note = /^seed (\d+), move \d+, with 2 seats, Length Short, Open hands On: /m.exec(run.stderr);
  assert.ok(note, run.stderr);
  assert.equal((await cli(['fuzz', dir, '--seed', note[1]])).code, 1);
  const clean = await cli(['fuzz', dir, '--seeds', '3', '--option', 'length=short', '--json']);
  assert.equal(clean.code, 0, clean.stderr);
  assert.deepEqual(jsonOut(clean), { leaks: 0, nondeterministic: 0 });
});

test('bots plays at least one match of every pair, and names the options of one that gets stuck', async () => {
  const game = await loadGame(dir);
  assert.deepEqual((({ matches, completed, deadlocks }) => ({ matches, completed, deadlocks }))((await bots(game, 1, undefined)).result), { matches: 5, completed: 5, deadlocks: 0 });
  const stuck: Game = { ...game, getLegalMoves: (s: any) => (s.open && s.short ? [] : s.left ? ['go'] : []) };
  const { result, problems } = await bots(stuck, 1, 'random');
  assert.equal(result.deadlocks, 1);
  assert.match(problems[0], /^match \d+, with 2 seats, Length Short, Open hands On: no seat has a legal move/);
  assert.equal((await bots(game, 1, undefined, undefined, { length: 'short', open: false })).result.matches, 1, '--option plays that setup only');
});

test('--option sets up one match, and a wrong one is refused with a sentence that names it', async () => {
  const moves = async (...args: string[]) => jsonOut(await cli(['sim', dir, '--json', ...args])).moves;
  assert.equal(await moves(), 6);
  assert.equal(await moves('--option', 'length=short'), 2);
  const refused = async (command: string, ...args: string[]) => {
    const run = await cli([command, dir, ...args]);
    assert.notEqual(run.code, 0);
    return run.stderr.trim();
  };
  assert.equal(await refused('sim', '--option', 'speed=9'), 'This game has no option called "speed".');
  assert.equal(await refused('bots', '--option', 'length=huge'), 'Length (length) must be short or long, not "huge".');
  assert.equal(await refused('fuzz', '--option', 'open=true'), 'Open hands (open) can only be changed with 2 players, not 3.');
  assert.match(await refused('sim', '--option', 'length'), /such as size=13/);
});
