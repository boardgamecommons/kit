// A move the game takes without listing it (Game.allowsMove), everywhere rules run: a host's room, a table on this device, and both
// hosts' engines on a player's 25 ms. The kernel tests are in packages/core/test/allows-move.test.ts.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { Miniflare } from 'miniflare';
import { createSandboxPool } from '@boardgamecommons/sandbox';
import { bundleGame } from '../../../packages/cli/src/bundle.ts';
import { workerModules } from '../../../packages/host/test/worker.ts';
import { browser, createTable, join as sit, push, root, Seat, waitSeq, waitYourTurn, withStack } from '../../../checks/lib.ts';

const dir = join(root, 'checks/fixtures/thrower');
const pool = createSandboxPool({ size: 1 });
const hosted = new Miniflare({ ...(await workerModules('test/fixtures/probe.ts')), compatibilityDate: '2026-07-01' });
after(() => Promise.all([pool.close(), hosted.dispose()]));

test("both hosts' engines take it within a player's 25 ms, from the version's own rules", async () => {
  const bundle = Buffer.from((await bundleGame(dir)).files['rules.js']).toString();
  const state = { seats: ['s0', 's1'], turn: 0, at: 0, secret: 'secret-1' };
  const argsJson = (move: unknown) => JSON.stringify({ state, seat: 's0', move, rngSeed: 'x' });
  const calls = [{ kind: 'throw', far: 123_456 }, { kind: 'throw', far: 123_456, note: 'hello' }].map((move) => ({ digest: 'thrower', bundle, op: 'apply', argsJson: argsJson(move), cpuMs: 25 }));
  const res = await hosted.dispatchFetch('http://rules/calls', { method: 'POST', body: JSON.stringify(calls) });
  const answers = ((await res.json()) as any[]).map((r) => JSON.parse(r.outcome.value));
  assert.deepEqual([answers[0].ok, answers[0].state.at, answers[1].ok], [true, 123_456, false]);
  for (const [i, c] of calls.entries()) assert.deepEqual(JSON.parse(await pool.run(bundle, c.op, c.argsJson)), answers[i]);
});

test('a room and a table on this device both play it, and refuse one with a field too many', async () => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, dir);
    const { tableId } = await createTable(stack, linkToken, 2, [1]);
    const seat = new Seat(stack, tableId, (await sit(stack, tableId, 'Ana')).token);
    const first = await seat.connect();
    const refused = seat.next((m) => m.t === 'error');
    seat.send({ t: 'move', move: { kind: 'throw', far: 500, note: 'hello' }, clientMoveId: 'a' });
    assert.equal(((await refused) as { error: string }).error, 'Throw from 0 to 1,000,000.');
    seat.send({ t: 'move', move: { kind: 'throw', far: 500 }, clientMoveId: 'b' });
    const next = await seat.turnAfter(first.seq);
    assert.deepEqual(next.view, { turn: 2, at: 1277 }, "the player's throw, then the bot's");
    assert.ok(!seat.raw.some((r) => r.includes('hello')));
    seat.close();

    const b = await browser();
    try {
      const page = await (await b.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' })).newPage();
      await page.goto(`${stack.shellUrl}/g/${linkToken}?local`);
      await page.fill('input[name=nickname]', 'Ana');
      await page.getByTestId('mode-bots').click();
      await page.locator('form button.primary').click();
      await page.waitForURL(/\/t\/local-/);
      await waitYourTurn(page);
      const game = page.frameLocator('iframe[data-testid=game-frame]').getByRole('button');
      await game.click();
      await waitSeq(page, 2);
      assert.equal(await game.textContent(), 'At 124233: throw');
    } finally {
      await b.close();
    }
  });
});
