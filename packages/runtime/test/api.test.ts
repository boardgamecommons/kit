// The API handlers are plain fetch handlers over a catalogue `Db`, with no Node server: what lets the hosted host
// share them (ticket 58).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { handleApi, type ApiCtx } from '../src/api.ts';
import { catalogOn, nodeDb } from '../src/catalog.ts';

test('handleApi answers a fetch Request from a catalogue on any Db', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bgc-api-'));
  const db = nodeDb(join(dir, 'catalog.sqlite'));
  try {
    const catalog = catalogOn(db);
    catalog.addVersion({ version_id: 'g@1.0.0+d', game_id: 'g', semver: '1.0.0', name: 'G', digest: 'd', ui: null, min_seats: 2, max_seats: 2, ai: null }, 'link1');
    const ctx: ApiCtx = {
      catalog,
      bucket: { put: async () => {} },
      room: async () => ({ status: 200, body: {} }),
      admit: async () => ({ problems: [], moves: 0, matches: 0 }),
      shellUrl: 'https://shell.example',
      sandboxUrl: 'https://frames.example',
      budget: { maxRooms: 1, maxBundleBytes: 100 },
      analyticsStaleMs: 1,
    };
    const call = (method: string, path: string, body?: string) => handleApi(new Request(`https://shell.example/api/v1/${path}`, { method, body }), ctx);

    const link = await call('GET', 'links/link1');
    assert.equal(link.status, 200);
    assert.deepEqual(await link.json(), { gameId: 'g', name: 'G', versionId: 'g@1.0.0+d', minSeats: 2, maxSeats: 2 });
    assert.equal((await call('GET', 'links/nope')).status, 404);

    // A body over the limit is refused while it streams in.
    const big = await call('POST', 'tables', JSON.stringify({ linkToken: 'link1', pad: 'x'.repeat(20_000) }));
    assert.equal(big.status, 413);

    // The catalogue's transaction leaves nothing behind when a write fails part way.
    assert.throws(() => catalog.addVersion({ version_id: 'g@1.0.0+e', game_id: 'g', semver: '1.0.0', name: 'G', digest: 'e', ui: null, min_seats: 2, max_seats: 2, ai: null }, 'link2'));
    assert.equal(catalog.version('g@1.0.0+e'), undefined);

    // Rematch rejects unseated tokens (403) and unfinished tables (409), and creates only one successor row.
    ctx.budget.maxRooms = 10;
    const created = await call('POST', 'tables', JSON.stringify({ linkToken: 'link1', seats: 2, bots: [], turnSeconds: 90 }));
    assert.equal(created.status, 200);
    const { tableId } = await created.json();
    const s0 = await (await call('POST', `tables/${tableId}/join`, JSON.stringify({ nickname: 'Maya' }))).json();
    const s1 = await (await call('POST', `tables/${tableId}/join`, JSON.stringify({ nickname: 'Alex' }))).json();

    assert.equal((await call('POST', `tables/${tableId}/rematch`, JSON.stringify({ token: 'bad-token' }))).status, 403);
    assert.equal((await call('POST', `tables/${tableId}/rematch`, JSON.stringify({ token: s0.token }))).status, 409);

    catalog.recordMoves(tableId, 4, ['s0'], Date.now());
    const [r0, r1] = await Promise.all([
      call('POST', `tables/${tableId}/rematch`, JSON.stringify({ token: s0.token })),
      call('POST', `tables/${tableId}/rematch`, JSON.stringify({ token: s1.token })),
    ]);
    assert.equal(r0.status, 200);
    assert.equal(r1.status, 200);
    const b0 = await r0.json();
    const b1 = await r1.json();
    assert.equal(b0.tableId, b1.tableId);
    assert.equal(catalog.tableCount(), 2, 'concurrent rematch calls create only one successor row');
    const info = await (await call('GET', `tables/${tableId}`)).json();
    assert.equal(info.rematchTableId, b0.tableId);
    const nextInfo = await (await call('GET', `tables/${b0.tableId}`)).json();
    assert.equal(nextInfo.turnSeconds, 90);
    assert.equal(nextInfo.linkToken, 'link1');
    assert.equal(nextInfo.seats.length, 2);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
