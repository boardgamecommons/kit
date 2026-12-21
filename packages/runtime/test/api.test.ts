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
    const linkBody = await link.json();
    assert.equal(linkBody.gameId, 'g');
    assert.equal(linkBody.name, 'G');
    assert.equal(linkBody.versionId, 'g@1.0.0+d');
    assert.equal(linkBody.minSeats, 2);
    assert.equal(linkBody.maxSeats, 2);
    assert.equal(linkBody.testersUsed, 0);
    assert.equal(linkBody.testersLimit, 50);
    assert.equal(linkBody.monthlyTablesRemaining, 1);
    assert.equal(linkBody.monthlyTablesLimit, 1);
    assert.match(linkBody.resetsAt, /^\d{4}-\d{2}-01T00:00:00\.000Z$/);
    assert.equal((await call('GET', 'links/nope')).status, 404);

    // A body over the limit is refused while it streams in.
    const big = await call('POST', 'tables', JSON.stringify({ linkToken: 'link1', pad: 'x'.repeat(20_000) }));
    assert.equal(big.status, 413);

    // The catalogue's transaction leaves nothing behind when a write fails part way.
    assert.throws(() => catalog.addVersion({ version_id: 'g@1.0.0+e', game_id: 'g', semver: '1.0.0', name: 'G', digest: 'e', ui: null, min_seats: 2, max_seats: 2, ai: null }, 'link2'));
    assert.equal(catalog.version('g@1.0.0+e'), undefined);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('distinct tester accounting, atomic 403 pre-check, structured cap errors, analytics quota, and waitlist capture', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bgc-quota-'));
  const db = nodeDb(join(dir, 'catalog.sqlite'));
  try {
    const catalog = catalogOn(db);
    catalog.addVersion({ version_id: 'g@1.0.0+d', game_id: 'g', semver: '1.0.0', name: 'G', digest: 'd', ui: null, min_seats: 2, max_seats: 5, ai: null }, 'link1');
    const ctx: ApiCtx = {
      catalog,
      bucket: { put: async () => {} },
      room: async () => ({ status: 200, body: {} }),
      admit: async () => ({ problems: [], moves: 0, matches: 0 }),
      shellUrl: 'https://shell.example',
      sandboxUrl: 'https://frames.example',
      budget: { maxRooms: 500, maxBundleBytes: 100 },
      analyticsStaleMs: 60_000,
      hosted: { adminSecret: 'secret' },
    };
    const call = (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
      handleApi(new Request(`https://shell.example/api/v1/${path}`, {
        method,
        headers: body === undefined ? headers : { ...headers, 'content-type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      }), ctx);

    // 5 returning browsers playing 15 matches on one private link record testersUsed === 5 instead of 75.
    const returningIds = ['browser-1', 'browser-2', 'browser-3', 'browser-4', 'browser-5'];
    for (let m = 0; m < 15; m++) {
      const started = await call('POST', 'tables', { linkToken: 'link1', seats: 5, bots: [], testerId: returningIds[0] });
      assert.equal(started.status, 200);
      const { tableId } = await started.json();
      for (const id of returningIds) {
        const joined = await call('POST', `tables/${tableId}/join`, { nickname: id, testerId: id });
        assert.equal(joined.status, 200);
      }
    }
    assert.equal(catalog.testers('link1'), 5, '5 returning browsers across 15 matches count as 5 distinct testers');

    // Fill the remaining 45 tester slots to reach 50 distinct testers, leaving 1 open table.
    let openTableId = '';
    for (let i = 6; i <= 50; i++) {
      if ((i - 6) % 5 === 0) {
        const t = await call('POST', 'tables', { linkToken: 'link1', seats: 5, bots: [], testerId: `tester-${i}` });
        assert.equal(t.status, 200);
        openTableId = (await t.json()).tableId;
      }
      const j = await call('POST', `tables/${openTableId}/join`, { nickname: `p${i}`, testerId: `tester-${i}` });
      assert.equal(j.status, 200);
    }
    assert.equal(catalog.testers('link1'), 50);

    // A returning tester can still start a table (with an open seat for recovery lookup).
    const tablesBeforeReturning = catalog.tableCount();
    const returningTableRes = await call('POST', 'tables', { linkToken: 'link1', seats: 2, bots: [], testerId: returningIds[0] });
    assert.equal(returningTableRes.status, 200);
    const { tableId: returningTableId } = await returningTableRes.json();
    const returningJoin = await call('POST', `tables/${returningTableId}/join`, { nickname: 'back', testerId: returningIds[0] });
    assert.equal(returningJoin.status, 200);
    assert.equal(catalog.tableCount(), tablesBeforeReturning + 1);

    // Attempting to start a table as a 51st tester returns HTTP 403 with TESTER_CAP_REACHED and does NOT increment monthly table count.
    const monthStart = Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1);
    const tablesBefore403 = catalog.tablesSince(monthStart);
    const blockedStart = await call('POST', 'tables', { linkToken: 'link1', seats: 2, bots: [], testerId: 'tester-51' });
    assert.equal(blockedStart.status, 403);
    const blockedBody = await blockedStart.json();
    assert.equal(blockedBody.code, 'TESTER_CAP_REACHED');
    assert.match(blockedBody.resetsAt, /^\d{4}-\d{2}-01T00:00:00\.000Z$/);
    assert.equal(blockedBody.openTableId, returningTableId);
    assert.equal(catalog.tablesSince(monthStart), tablesBefore403, 'failed 403 start never increments monthly table counter');

    // Joining as a 51st tester also returns 403 TESTER_CAP_REACHED.
    const blockedJoin = await call('POST', `tables/${returningTableId}/join`, { nickname: 'newbie', testerId: 'tester-51' });
    assert.equal(blockedJoin.status, 403);
    assert.equal((await blockedJoin.json()).code, 'TESTER_CAP_REACHED');

    // Joining a full table as a returning tester returns 409 TABLE_FULL with openTableId pointing at another open table.
    const fullTableJoin = await call('POST', `tables/${openTableId}/join`, { nickname: 'back', testerId: returningIds[0] });
    assert.equal(fullTableJoin.status, 409);
    const fullBody = await fullTableJoin.json();
    assert.equal(fullBody.code, 'TABLE_FULL');
    assert.equal(fullBody.openTableId, returningTableId);

    // Monthly table cap returns 429 MONTHLY_TABLE_CAP_REACHED with resetsAt and openTableId.
    const setLimit = await call('POST', 'limits', { monthlyTables: tablesBefore403 }, { authorization: 'Bearer secret' });
    assert.equal(setLimit.status, 200);
    const cappedStart = await call('POST', 'tables', { linkToken: 'link1', seats: 2, bots: [], testerId: returningIds[0] });
    assert.equal(cappedStart.status, 429);
    const cappedBody = await cappedStart.json();
    assert.equal(cappedBody.code, 'MONTHLY_TABLE_CAP_REACHED');
    assert.match(cappedBody.resetsAt, /^\d{4}-\d{2}-01T00:00:00\.000Z$/);
    assert.equal(cappedBody.openTableId, returningTableId);

    // Analytics exposes quota headroom fields; GET /status stays admin-gated.
    assert.equal((await call('GET', 'status')).status, 403);
    const analytics = await call('GET', 'games/g/analytics', undefined, { authorization: 'Bearer link1' });
    assert.equal(analytics.status, 200);
    const analyticsBody = await analytics.json();
    assert.equal(analyticsBody.testersUsed, 50);
    assert.equal(analyticsBody.testersLimit, 50);
    assert.equal(analyticsBody.monthlyTablesRemaining, 0);
    assert.equal(analyticsBody.monthlyTablesLimit, tablesBefore403);
    assert.match(analyticsBody.resetsAt, /^\d{4}-\d{2}-01T00:00:00\.000Z$/);

    // Waitlist endpoint validates input and stores only contact + tier.
    assert.equal((await call('POST', 'waitlist', { contact: 'not-an-email', tier: 'creator_pro' })).status, 400);
    assert.equal((await call('POST', 'waitlist', { contact: 'dev@studio.com', tier: 'invalid_tier' })).status, 400);
    const wl1 = await call('POST', 'waitlist', { contact: 'dev@studio.com', tier: 'creator_pro' });
    assert.equal(wl1.status, 201);
    assert.deepEqual(await wl1.json(), { ok: true, tier: 'creator_pro' });
    const wl2 = await call('POST', 'waitlist', { contact: 'host@club.org', tier: 'host_pass' });
    assert.equal(wl2.status, 201);
    assert.equal(catalog.waitlistCount(), 2);
    assert.deepEqual(catalog.waitlistEntries().map((e) => ({ contact: e.contact, tier: e.tier })), [
      { contact: 'host@club.org', tier: 'host_pass' },
      { contact: 'dev@studio.com', tier: 'creator_pro' },
    ]);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
