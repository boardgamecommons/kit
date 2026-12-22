// R-5 (proxy): kill switch per game version and spend caps on the hosting account.
// Acceptance: revocation stops live tables in under 10 s.
// The kill switch is checked literally. Spend caps are a proxy: a local budget guard, since there is no hosting account.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Seat, api, createTable, join, push, root, withStack } from './lib.ts';

test('revoking a version stops every live table on it in under 10 s and blocks new ones', async () => {
  await withStack(async (stack) => {
    const { linkToken, versionId } = await push(stack, `${root}/packages/games/hex`);
    const seats: Seat[] = [];
    const tableIds: string[] = [];
    for (let i = 0; i < 3; i++) {
      const { tableId } = await createTable(stack, linkToken, 2);
      tableIds.push(tableId);
      const tokens = [];
      for (const n of ['a', 'b']) tokens.push((await join(stack, tableId, `${n}${i}`)).token);
      for (const tok of tokens) {
        const s = new Seat(stack, tableId, tok);
        await s.connect();
        seats.push(s);
      }
    }
    const started = Date.now();
    const res = await api(stack, 'POST', `/api/v1/versions/${encodeURIComponent(versionId)}/revoke`, { reason: 'check R-5' });
    assert.equal(res.status, 200);
    const stopped = await Promise.all(
      seats.map((s) => new Promise<number>((done) => {
        if (s.messages.some((m) => m.t === 'revoked')) return done(Date.now() - started);
        s.next((m) => m.t === 'revoked', 10_000).then(() => done(Date.now() - started), () => done(Infinity));
        s.ws.addEventListener('close', () => done(Date.now() - started));
      })),
    );
    console.log(`tables stopped after ${Math.max(...stopped)} ms`);
    assert.ok(Math.max(...stopped) < 10_000, 'every live table stopped in under 10 s');

    const f = seats[0];
    const again = new Seat(stack, tableIds[0], f.token);
    const reconnected = await Promise.race([
      again.connect().then(() => 'frame'),
      again.next((m) => m.t === 'revoked').then(() => 'revoked'),
      new Promise((done) => again.ws.addEventListener('close', () => done('closed'))),
    ]);
    assert.notEqual(reconnected, 'frame', 'a revoked table does not resume');
    assert.equal((await api(stack, 'POST', `/api/v1/tables/${tableIds[0]}/join`, { nickname: 'late' })).status, 410);
    assert.equal((await api(stack, 'POST', '/api/v1/tables', { linkToken, seats: 2, bots: [] })).status, 410);
    for (const s of seats) s.close();
  });
});

test('the local budget guard refuses rooms and bundles past its caps, failing closed', async () => {
  await withStack(
    async (stack) => {
      const { linkToken } = await push(stack, `${root}/packages/games/hex`);
      for (let i = 0; i < 3; i++) await createTable(stack, linkToken, 2);
      const over = await api(stack, 'POST', '/api/v1/tables', { linkToken, seats: 2, bots: [] });
      assert.equal(over.status, 429);
      assert.match(JSON.stringify(over.body), /budget|limit|cap/i);
      const big = await fetch(`${stack.apiUrl}/api/v1/publish`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ manifest: { id: 'big', version: '1.0.0', name: 'Big' }, files: { 'rules.js': 'x'.repeat(4_000_000) } }) });
      assert.equal(big.status, 413);
    },
    { budget: { maxRooms: 3, maxBundleBytes: 2_000_000 } },
  );
});
