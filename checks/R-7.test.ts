// R-7 (P1): admission checks on push: 50-turn determinism and leak fuzz.
// Acceptance: a deliberately leaky projectView is rejected.
// The runtime runs admission itself, in the rules sandbox, before it stores a version: a check in the CLI alone
// could be skipped by posting to the API directly.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Game } from '../packages/core/src/types.ts';
import { api, cli, core, GAMES, push, root, withStack } from './lib.ts';

const LEAKY = ['leaky', 'leaky-deal', 'leaky-liar', 'leaky-partners'];

test('push admits the reference games after 50-turn matches, and rejects every leaky fixture with the reason', async () => {
  await withStack(async (stack) => {
    for (const game of GAMES) {
      const out = (await push(stack, `${root}/packages/games/${game}`)) as any;
      assert.ok(out.admission?.matches >= 1 && out.admission.moves >= 50 * out.admission.matches, `${game}: admission played ${out.admission?.moves} moves over ${out.admission?.matches} matches`);
    }
    for (const fixture of LEAKY) {
      const run = await cli(['push', `${root}/checks/fixtures/${fixture}`, '--registry', stack.apiUrl, '--json']);
      assert.notEqual(run.code, 0, `${fixture} was published`);
      assert.match(run.stderr, /did not pass admission/i, `${fixture}: ${run.stderr.slice(0, 300)}`);
      assert.match(run.stderr, /reached|private to|hidden randomness/, `${fixture} was refused for the wrong reason: ${run.stderr.slice(0, 300)}`);
    }
  });
});

test('the API itself refuses a leaky bundle posted without the CLI, and stores nothing', async () => {
  await withStack(async (stack) => {
    const { bundleGame } = await import('../packages/cli/src/bundle.ts');
    const { manifest, files } = await bundleGame(`${root}/checks/fixtures/leaky`);
    const body = { manifest: { ...manifest, minSeats: 2, maxSeats: 2 }, files: Object.fromEntries(Object.entries(files).map(([p, b]) => [p, Buffer.from(b).toString('base64')])) };
    const res = await api(stack, 'POST', '/api/v1/publish', body);
    assert.equal(res.status, 422, JSON.stringify(res.body));
    assert.match(res.body.error, /did not pass admission/i);
    // The refusal stored no catalog row: a clean bundle under the same id and version now publishes.
    const clean = await bundleGame(`${root}/packages/games/hex`);
    const fixed = { manifest: { ...manifest, minSeats: 2, maxSeats: 2 }, files: Object.fromEntries(Object.entries(clean.files).map(([p, b]) => [p, Buffer.from(b).toString('base64')])) };
    const ok = await api(stack, 'POST', '/api/v1/publish', fixed);
    assert.equal(ok.status, 200, `the refused version held its semver: ${JSON.stringify(ok.body)}`);
    assert.match(ok.body.versionId, /^leaky@1\.0\.0\+/);
  });
});

test('admission flags a game whose moves are not deterministic', async () => {
  const { admit, hostOf } = await core();
  const hex = (await import('../packages/games/hex/src/index.ts')).default as unknown as Game;
  // The sandbox removes Math.random and Date, so this can only be shown in-process: the detector must still work.
  const unseeded: Game = { ...hex, setup: (ctx) => ({ ...(hex.setup(ctx) as object), noise: Math.random() }) };
  const { problems } = await admit(hostOf(unseeded), ['s0', 's1']);
  assert.ok(problems.some((p) => p.kind === 'nondeterministic'), JSON.stringify(problems.slice(0, 3)));
  const clean = await admit(hostOf(hex), ['s0', 's1']);
  assert.deepEqual(clean.problems, []);
});
