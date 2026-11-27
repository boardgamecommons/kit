// T-6: action log and replay. Acceptance: any finished match replays to the same final state.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GAMES, api, core, createTable, loadGame, push, root, withStack } from './lib.ts';

for (const name of GAMES) {
  test(`${name}: 25 finished bot matches replay from seed + version + log to the same final hash`, async () => {
    const game = await loadGame(name);
    const { hostOf, startMatch, playBots, replay, stateHash } = await core();
    const host = hostOf(game);
    for (let i = 0; i < 25; i++) {
      const seats = Array.from({ length: game.minSeats + (i % (game.maxSeats - game.minSeats + 1)) }, (_, k) => `s${k}`);
      const rec = await playBots(host, await startMatch(host, { version: `${name}@0.0.0+t`, seats, bots: seats, seed: i.toString(16).padStart(64, '6') }));
      assert.ok(game.outcome(rec.state as any));
      const r = await replay(host, { version: rec.version, seats: rec.seats, bots: rec.bots, seed: rec.seed }, rec.log);
      assert.equal(r.hash, stateHash(rec.state));
    }
  });
}

test('a finished table on the runtime publishes its log and seed, and replaying them gives its final hash', async () => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, `${root}/packages/games/hex`);
    const { tableId } = await createTable(stack, linkToken, 2, [0, 1]);
    let res: any;
    for (let i = 0; i < 100; i++) {
      res = await api(stack, 'GET', `/api/v1/tables/${tableId}/replay`);
      if (res.status === 200) break;
      await new Promise((r) => setTimeout(r, 200));
    }
    assert.equal(res.status, 200, 'replay is available once the bots finish');
    const { version, seats, bots, seed, log, finalHash } = res.body;
    assert.match(version, /^hex@/);
    for (const e of log) assert.doesNotMatch(JSON.stringify(e.events), /<[a-z/]/i, 'no HTML in the log');
    const { hostOf, replay } = await core();
    const r = await replay(hostOf(await loadGame('hex')), { version, seats, bots, seed }, log);
    assert.equal(r.hash, finalHash);
  });
});

test('an unfinished table does not reveal its seed', async () => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, `${root}/packages/games/hex`);
    const { tableId } = await createTable(stack, linkToken, 2);
    const res = await api(stack, 'GET', `/api/v1/tables/${tableId}/replay`);
    assert.notEqual(res.status, 200);
    assert.ok(!JSON.stringify(res.body).includes('seed'));
  });
});
