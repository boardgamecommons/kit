// C-5: CLI with local simulator, headless random/MCTS bot runs, determinism and leak fuzz, bgc push.
// 1,000 bot matches without deadlock for a reference game; under 5 min is a hypothesis target, reported not gated.
import { selectPart } from '../scripts/test-parts.ts';
import { optionRuns } from '@boardgamecommons/core';
import gin from '@boardgamecommons/game-gin-rummy';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cli, EVERY_GAME, jsonOut, push, root, withStack } from './lib.ts';

const part = selectPart(import.meta.filename);

if (part('other')) test('1,000 random-bot Hearts matches finish with zero deadlocks', async () => {
  const run = await cli(['bots', 'hearts', '--matches', '1000', '--json']);
  assert.equal(run.code, 0, run.stderr);
  const out = jsonOut(run);
  assert.equal(out.matches, 1000);
  assert.equal(out.completed, 1000);
  assert.equal(out.deadlocks, 0);
  console.log(`1,000 Hearts matches in ${(run.ms / 1000).toFixed(1)} s (target under 300 s, hypothesis)`);
});

if (part('other')) test('MCTS bots play Hex to the end', async () => {
  const out = jsonOut(await cli(['bots', 'hex', '--bot', 'mcts', '--matches', '10', '--json']));
  assert.equal(out.completed, 10);
  assert.equal(out.deadlocks, 0);
});

if (part('other')) test('the simulator is deterministic for a seed', async () => {
  const a = jsonOut(await cli(['sim', 'terraces', '--seed', 'abc', '--json']));
  const b = jsonOut(await cli(['sim', 'terraces', '--seed', 'abc', '--json']));
  assert.ok(a.hash && a.outcome);
  assert.deepEqual(a, b);
});

// A test each, with a limit each: random players take thousands of moves to finish a match of Gin rummy, and every new game would eat into one limit.
if (part('other')) for (const g of EVERY_GAME.filter((g) => g !== 'gin-rummy'))
  test(`determinism and leak fuzz pass on ${g}`, async () => {
    const run = await cli(['fuzz', g, '--seeds', '20', '--json']);
    assert.equal(run.code, 0, run.stderr);
    const out = jsonOut(run);
    assert.equal(out.leaks, 0);
    assert.equal(out.nondeterministic, 0);
  });

// --seed replays the same numbered setup as --seeds, including every option combination.
const matches = Math.max(20, optionRuns(gin).runs.length);
for (let seed = 0; seed < matches; seed++) {
  if (!part(`gin-${seed % 4}`)) continue;
  test(`determinism and leak fuzz pass on gin-rummy, seed ${seed}`, async () => {
    const run = await cli(['fuzz', 'gin-rummy', '--seed', String(seed), '--json']);
    assert.equal(run.code, 0, run.stderr);
    const out = jsonOut(run);
    assert.equal(out.leaks, 0);
    assert.equal(out.nondeterministic, 0);
  });
}

if (part('other')) test('the fuzzer catches a deliberately leaky projectView', async () => {
  const run = await cli(['fuzz', `${root}/checks/fixtures/leaky`, '--seeds', '5', '--json']);
  assert.notEqual(run.code, 0, 'fuzz should fail on a leaky game');
  assert.ok(jsonOut(run).leaks > 0);
});

if (part('other')) test('bgc push publishes a game to the local runtime', async () => {
  await withStack(async (stack) => {
    const out = await push(stack, `${root}/packages/games/hex`);
    assert.match(out.versionId, /^hex@\d+\.\d+\.\d+\+[0-9a-f]{64}$/);
    assert.equal((await fetch(out.link)).status, 200);
  });
});
