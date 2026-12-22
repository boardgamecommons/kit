// The API handlers are plain fetch handlers over a catalogue `Db`, with no Node server: what lets the hosted host
// share them (ticket 58).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gameAnalytics, versionAnalytics } from '../src/analytics.ts';
import { handleApi, type ApiCtx } from '../src/api.ts';
import { catalogOn, type Db } from '../src/catalog.ts';
import { nodeDb } from '../src/catalog-node.ts';

function makeCtx(catalog: ReturnType<typeof catalogOn>, analyticsStaleMs = 60_000): ApiCtx {
  return {
    catalog,
    bucket: { put: async () => {} },
    room: async () => ({ status: 200, body: {} }),
    admit: async () => ({ problems: [], moves: 0, matches: 0 }),
    shellUrl: 'https://shell.example',
    sandboxUrl: 'https://frames.example',
    budget: { maxRooms: 1, maxBundleBytes: 100 },
    analyticsStaleMs,
  };
}

test('handleApi answers a fetch Request from a catalogue on any Db', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bgc-api-'));
  const db = nodeDb(join(dir, 'catalog.sqlite'));
  try {
    const catalog = catalogOn(db);
    catalog.addVersion({ version_id: 'g@1.0.0+d', game_id: 'g', semver: '1.0.0', name: 'G', digest: 'd', ui: null, min_seats: 2, max_seats: 2, ai: null }, 'link1');
    const ctx = makeCtx(catalog, 1);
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

test('POST /tables/:id/reports accepts mid-game seated bug reports, rate-limits per seat, and surfaces in analytics without affecting feedback', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bgc-reports-'));
  const db = nodeDb(join(dir, 'catalog.sqlite'));
  try {
    const catalog = catalogOn(db);
    catalog.addVersion({ version_id: 'harbour-watch@1.0.0+d', game_id: 'harbour-watch', semver: '1.0.0', name: 'Harbour Watch', digest: 'd', ui: null, min_seats: 5, max_seats: 8, ai: null }, 'link-hw');
    const ctx: ApiCtx = {
      catalog,
      bucket: { put: async () => {} },
      room: async () => ({ status: 200, body: {} }),
      admit: async () => ({ problems: [], moves: 0, matches: 0 }),
      shellUrl: 'https://shell.example',
      sandboxUrl: 'https://frames.example',
      budget: { maxRooms: 5, maxBundleBytes: 100 },
      analyticsStaleMs: 60_000,
    };
    const call = (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
      handleApi(new Request(`https://shell.example/api/v1/${path}`, {
        method,
        headers: body === undefined ? headers : { ...headers, 'content-type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      }), ctx);

    const created = await (await call('POST', 'tables', { linkToken: 'link-hw', seats: 5, bots: [1, 2, 3, 4] })).json() as { tableId: string };
    const joined = await (await call('POST', `tables/${created.tableId}/join`, { nickname: 'Maya' })).json() as { seat: string; token: string };
    catalog.recordMoves(created.tableId, 7, null, Date.now());

    // Post-game feedback is still rejected with 409 while t.ended === null.
    assert.equal((await call('POST', `tables/${created.tableId}/feedback`, { token: joined.token, rating: 5 })).status, 409);

    // Unseated tokens are rejected with 403.
    assert.equal((await call('POST', `tables/${created.tableId}/reports`, { token: 'wrong', category: 'rules', note: 'Bad token' })).status, 403);

    // Validation: invalid category, empty note, and > 1,000 char note return 400.
    assert.equal((await call('POST', `tables/${created.tableId}/reports`, { token: joined.token, category: 'invalid', note: 'Oops' })).status, 400);
    assert.equal((await call('POST', `tables/${created.tableId}/reports`, { token: joined.token, category: 'rules', note: '   ' })).status, 400);
    assert.equal((await call('POST', `tables/${created.tableId}/reports`, { token: joined.token, category: 'rules', note: 'x'.repeat(1001) })).status, 400);

    // Mid-game report succeeds with HTTP 201 and defaults seq to current table moves (or uses explicit seq).
    const first = await call('POST', `tables/${created.tableId}/reports`, { token: joined.token, category: 'rules', note: 'Crate stamping prompt overlapped.' });
    assert.equal(first.status, 201);
    const firstBody = await first.json() as any;
    assert.equal(firstBody.seat, 's0');
    assert.equal(firstBody.category, 'rules');
    assert.equal(firstBody.seq, 7);

    // Up to 5 reports per seat in the window succeed; the 6th is rate-limited with HTTP 429.
    for (let i = 2; i <= 5; i++) {
      const r = await call('POST', `tables/${created.tableId}/reports`, { token: joined.token, category: 'display', note: `Report ${i}`, seq: i + 6 });
      assert.equal(r.status, 201);
    }
    const sixth = await call('POST', `tables/${created.tableId}/reports`, { token: joined.token, category: 'softlock', note: 'Too many reports' });
    assert.equal(sixth.status, 429);

    // Creator analytics surfaces the submitted mid-game reports alongside post-game feedback.
    const analytics = await (await call('GET', 'games/harbour-watch/analytics', undefined, { authorization: 'Bearer link-hw' })).json() as any;
    assert.equal(analytics.versions[0].issueReports.count, 5);
    assert.equal(analytics.versions[0].issueReports.entries[4].note, 'Crate stamping prompt overlapped.');
    assert.equal(analytics.versions[0].issueReports.entries[4].seq, 7);
    assert.equal(analytics.versions[0].feedback.count, 0);

    // Once the match ends, post-game feedback still works once per seat.
    catalog.recordMoves(created.tableId, 12, ['s0'], Date.now());
    assert.equal((await call('POST', `tables/${created.tableId}/feedback`, { token: joined.token, rating: 5, comment: 'Great game!' })).status, 201);
    assert.equal((await call('POST', `tables/${created.tableId}/feedback`, { token: joined.token, rating: 4 })).status, 409);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('seat reclaim tokens, 6-character codes, single-use rotation, and host reissue', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bgc-reclaim-'));
  const db = nodeDb(join(dir, 'catalog.sqlite'));
  const roomOps: { tableId: string; op: string; body: any }[] = [];
  try {
    const catalog = catalogOn(db);
    catalog.addVersion({ version_id: 'g@1.0.0+d', game_id: 'g', semver: '1.0.0', name: 'G', digest: 'd', ui: null, min_seats: 2, max_seats: 3, ai: null }, 'link1');
    const ctx: ApiCtx = {
      catalog,
      bucket: { put: async () => {} },
      room: async (tableId, op, body) => {
        roomOps.push({ tableId, op, body });
        return { status: 200, body: { ok: true } };
      },
      admit: async () => ({ problems: [], moves: 0, matches: 0 }),
      shellUrl: 'https://shell.example',
      sandboxUrl: 'https://frames.example',
      budget: { maxRooms: 5, maxBundleBytes: 100 },
      analyticsStaleMs: 1,
    };
    const call = (method: string, path: string, body?: unknown) =>
      handleApi(new Request(`https://shell.example/api/v1/${path}`, {
        method,
        body: body === undefined ? undefined : JSON.stringify(body),
      }), ctx);

    // Create a 3-seat table with 1 bot (s2) and 2 human seats (s0 host, s1 guest).
    const created = await (await call('POST', 'tables', { linkToken: 'link1', seats: 3, bots: [2] })).json();
    const tableId = created.tableId as string;
    const host = await (await call('POST', `tables/${tableId}/join`, { nickname: 'Maya' })).json();
    const player = await (await call('POST', `tables/${tableId}/join`, { nickname: 'Leo' })).json();
    assert.equal(host.seat, 's0');
    assert.equal(player.seat, 's1');

    // Full table rejects a third join with 409.
    assert.equal((await call('POST', `tables/${tableId}/join`, { nickname: 'Extra' })).status, 409);

    // Unauthorised caller cannot mint a reclaim token.
    assert.equal((await call('POST', `tables/${tableId}/reclaim-token`, { token: 'bogus' })).status, 403);

    // Player mints a recovery token + 6-char code; permanent token is never in reclaimUrl.
    const mintRes = await call('POST', `tables/${tableId}/reclaim-token`, { token: player.token });
    assert.equal(mintRes.status, 200);
    const minted = await mintRes.json();
    assert.equal(minted.seat, 's1');
    assert.match(minted.code, /^[A-Z0-9]{3}-[A-Z0-9]{3}$/);
    assert.ok(minted.reclaimUrl.includes(`?seat=${minted.reclaimToken}`));
    assert.ok(!minted.reclaimUrl.includes(player.token));

    // Redeem by reclaimToken rotates the seat token and disconnects stale sockets.
    const reclaimRes = await call('POST', `tables/${tableId}/reclaim`, { token: minted.reclaimToken });
    assert.equal(reclaimRes.status, 200);
    const reclaimed = await reclaimRes.json();
    assert.equal(reclaimed.seat, 's1');
    assert.equal(reclaimed.nickname, 'Leo');
    assert.notEqual(reclaimed.token, player.token);
    assert.equal(catalog.seatFor(tableId, player.token), undefined);
    assert.equal(catalog.seatFor(tableId, reclaimed.token), 's1');
    assert.ok(roomOps.some((o) => o.tableId === tableId && o.op === 'disconnect' && o.body?.seat === 's1'));

    // Single-use: re-redeeming the same token or code fails with 403.
    assert.equal((await call('POST', `tables/${tableId}/reclaim`, { token: minted.reclaimToken })).status, 403);
    assert.equal((await call('POST', `tables/${tableId}/reclaim`, { code: minted.code })).status, 403);

    // Redeem by 6-char code (case/punctuation insensitive).
    const mint2 = await (await call('POST', `tables/${tableId}/reclaim-token`, { token: reclaimed.token })).json();
    const byCode = await call('POST', `tables/${tableId}/reclaim`, { code: mint2.code.toLowerCase().replace('-', ' ') });
    assert.equal(byCode.status, 200);
    const reclaimed2 = await byCode.json();
    assert.equal(reclaimed2.seat, 's1');
    assert.notEqual(reclaimed2.token, reclaimed.token);

    // Non-host (s1) cannot reissue a seat link.
    assert.equal((await call('POST', `tables/${tableId}/seats/s0/reissue`, { token: reclaimed2.token })).status, 403);
    // Host cannot reissue a bot seat.
    assert.equal((await call('POST', `tables/${tableId}/seats/s2/reissue`, { token: host.token })).status, 400);
    // Host cannot reissue an unoccupied seat.
    assert.equal((await call('POST', `tables/${tableId}/seats/s9/reissue`, { token: host.token })).status, 404);

    // Host (s0) reissues a recovery link for s1: immediately rotates s1's token and disconnects stale sockets.
    roomOps.length = 0;
    const reissueRes = await call('POST', `tables/${tableId}/seats/s1/reissue`, { token: host.token });
    assert.equal(reissueRes.status, 200);
    const reissued = await reissueRes.json();
    assert.equal(reissued.seat, 's1');
    assert.equal(reissued.nickname, 'Leo');
    assert.equal(catalog.seatFor(tableId, reclaimed2.token), undefined);
    assert.ok(roomOps.some((o) => o.tableId === tableId && o.op === 'disconnect' && o.body?.seat === 's1'));

    // Locked-out player redeems the host-reissued link and gets a working seat token.
    const finalRes = await call('POST', `tables/${tableId}/reclaim`, { token: reissued.reclaimToken });
    assert.equal(finalRes.status, 200);
    const finalSeat = await finalRes.json();
    assert.equal(finalSeat.seat, 's1');
    assert.equal(catalog.seatFor(tableId, finalSeat.token), 's1');

    // Expired recovery token cannot be redeemed.
    catalog.addReclaimToken({
      token_hash: 'expired-hash',
      code_hash: 'expired-code-hash',
      table_id: tableId,
      seat: 's1',
      expires: Date.now() - 1000,
    });
    assert.equal(catalog.redeemReclaimToken(tableId, 'expired-hash', 'token', Date.now(), 'new-tok'), null);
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

test('handleApi blocks non-admin reads on a revoked table log while allowing admin access', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bgc-api-revoke-log-'));
  const db = nodeDb(join(dir, 'catalog.sqlite'));
  try {
    const catalog = catalogOn(db);
    const versionId = 'g@1.0.0+d';
    const adminSecret = 'test-admin-secret';
    catalog.addVersion({ version_id: versionId, game_id: 'g', semver: '1.0.0', name: 'G', digest: 'd', ui: null, min_seats: 2, max_seats: 2, ai: null }, 'link1');
    const roomCalls: string[] = [];
    const ctx: ApiCtx = {
      catalog,
      bucket: { put: async () => {} },
      room: async (_tableId, op) => {
        roomCalls.push(op);
        if (op === 'log') return { status: 200, body: { log: [{ seq: 1, seat: 's0', events: [] }] } };
        return { status: 200, body: { ok: true } };
      },
      admit: async () => ({ problems: [], moves: 0, matches: 0 }),
      shellUrl: 'https://shell.example',
      sandboxUrl: 'https://frames.example',
      budget: { maxRooms: 2, maxBundleBytes: 100 },
      analyticsStaleMs: 1,
      hosted: { adminSecret },
    };
    const call = (method: string, path: string, body?: unknown, headers?: Record<string, string>, overrideCtx: ApiCtx = ctx) =>
      handleApi(
        new Request(`https://shell.example/api/v1/${path}`, {
          method,
          headers: body === undefined ? headers : { 'content-type': 'application/json', ...headers },
          body: body === undefined ? undefined : JSON.stringify(body),
        }),
        overrideCtx,
      );

    const created = await call('POST', 'tables', { linkToken: 'link1', seats: 2 });
    assert.equal(created.status, 200);
    const { tableId } = (await created.json()) as { tableId: string };

    // Before revocation, unauthenticated log reads succeed.
    const liveLogRes = await call('GET', `tables/${tableId}/log`);
    assert.equal(liveLogRes.status, 200);

    const revokeRes = await call('POST', `versions/${encodeURIComponent(versionId)}/revoke`, { reason: 'withdrawn' }, { authorization: `Bearer ${adminSecret}` });
    assert.equal(revokeRes.status, 200);

    roomCalls.length = 0;
    const replayRes = await call('GET', `tables/${tableId}/replay`);
    assert.equal(replayRes.status, 410);
    const logRes = await call('GET', `tables/${tableId}/log`);
    assert.equal(logRes.status, 410);
    assert.deepEqual(roomCalls, [], 'revoked non-admin requests must not be forwarded to the room');

    const adminLogRes = await call('GET', `tables/${tableId}/log`, undefined, { authorization: `Bearer ${adminSecret}` });
    assert.equal(adminLogRes.status, 200);
    assert.deepEqual(await adminLogRes.json(), { log: [{ seq: 1, seat: 's0', events: [] }] });

    // In local unhosted mode (no hosted.adminSecret), revoked table logs return 410.
    const unhostedLogRes = await call('GET', `tables/${tableId}/log`, undefined, undefined, { ...ctx, hosted: undefined });
    assert.equal(unhostedLogRes.status, 410);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('GET games/:id/analytics matches versionAnalytics across versions, empty versions, and feedback ordering', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bgc-analytics-'));
  const db = nodeDb(join(dir, 'catalog.sqlite'));
  try {
    const catalog = catalogOn(db);
    // Re-running catalogOn on an existing database is idempotent.
    catalogOn(db);

    const now = Date.now();
    const staleMs = 60_000;
    const insertVersion = (vid: string, gid: string, semver: string, name: string, link: string, created: number, revoked: string | null = null) => {
      db.run(
        'INSERT INTO versions (version_id, game_id, semver, name, digest, ui, min_seats, max_seats, ai, host_protocol, revoked, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        vid, gid, semver, name, 'd', null, 2, 2, null, 1, revoked, created,
      );
      db.run(
        'INSERT INTO games (game_id, link_token, latest, owner) VALUES (?, ?, ?, ?) ON CONFLICT (game_id) DO UPDATE SET latest = excluded.latest',
        gid, link, vid, null,
      );
    };

    // Three versions for target game 'g': v1 (revoked + unfinished table), v2 (rich matches + feedback), v3 (empty).
    insertVersion('g@1.0.0+a', 'g', '1.0.0', 'Game G', 'link-g', now - 300_000, 'superseded');
    insertVersion('g@1.1.0+b', 'g', '1.1.0', 'Game G', 'link-g', now - 200_000);
    insertVersion('g@1.2.0+c', 'g', '1.2.0', 'Game G', 'link-g', now - 100_000);
    // Unrelated game 'other' to confirm cross-game isolation.
    insertVersion('other@1.0.0+x', 'other', '1.0.0', 'Other', 'link-other', now - 150_000);

    // v1: one unfinished table (counts as revoked)
    db.run(
      'INSERT INTO tables (table_id, version_id, link_token, seats, bots, turn_seconds, created, moves, last_move, ended, winners) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      't-v1-1', 'g@1.0.0+a', 'link-g', 2, '[]', null, now - 290_000, 3, now - 280_000, null, null,
    );

    // v2: completed solo win, completed shared tie, abandoned table, and in-progress table
    db.run(
      'INSERT INTO tables (table_id, version_id, link_token, seats, bots, turn_seconds, created, moves, last_move, ended, winners) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      't-v2-1', 'g@1.1.0+b', 'link-g', 2, '[]', null, now - 180_000, 10, now - 170_000, now - 170_000, JSON.stringify(['s0']),
    );
    db.run(
      'INSERT INTO tables (table_id, version_id, link_token, seats, bots, turn_seconds, created, moves, last_move, ended, winners) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      't-v2-2', 'g@1.1.0+b', 'link-g', 2, '[]', null, now - 160_000, 14, now - 140_000, now - 140_000, JSON.stringify(['s0', 's1']),
    );
    db.run(
      'INSERT INTO tables (table_id, version_id, link_token, seats, bots, turn_seconds, created, moves, last_move, ended, winners) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      't-v2-3', 'g@1.1.0+b', 'link-g', 2, '[]', null, now - 150_000, 2, now - 120_000, null, null,
    );
    db.run(
      'INSERT INTO tables (table_id, version_id, link_token, seats, bots, turn_seconds, created, moves, last_move, ended, winners) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      't-v2-4', 'g@1.1.0+b', 'link-g', 2, '[]', null, now - 10_000, 1, now - 5_000, null, null,
    );

    // Feedback on v2 with explicit timestamps including a tie to verify submitted DESC, rowid DESC ordering.
    db.run('INSERT INTO feedback (table_id, seat, rating, comment, submitted) VALUES (?, ?, ?, ?, ?)', 't-v2-1', 's0', 3, 'first', now - 100_000);
    db.run('INSERT INTO feedback (table_id, seat, rating, comment, submitted) VALUES (?, ?, ?, ?, ?)', 't-v2-1', 's1', 4, 'tie-older-rowid', now - 50_000);
    db.run('INSERT INTO feedback (table_id, seat, rating, comment, submitted) VALUES (?, ?, ?, ?, ?)', 't-v2-2', 's0', 5, 'tie-newer-rowid', now - 50_000);

    // Unrelated game table and feedback
    db.run(
      'INSERT INTO tables (table_id, version_id, link_token, seats, bots, turn_seconds, created, moves, last_move, ended, winners) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      't-other-1', 'other@1.0.0+x', 'link-other', 2, '[]', null, now - 140_000, 99, now - 130_000, now - 130_000, JSON.stringify(['s1']),
    );
    db.run('INSERT INTO feedback (table_id, seat, rating, comment, submitted) VALUES (?, ?, ?, ?, ?)', 't-other-1', 's0', 1, 'other game', now - 10_000);

    // Direct gameAnalytics matches per-version versionAnalytics identically (normalising node:sqlite null-prototype rows).
    const versions = catalog.versionsOf('g');
    const batched = gameAnalytics(catalog, 'g', versions, now, staleMs);
    const perVersion = JSON.parse(JSON.stringify(versions.map((v) => versionAnalytics(catalog, v, now, staleMs))));
    assert.deepEqual(batched, perVersion);

    // Empty versions list returns an empty array.
    assert.deepEqual(gameAnalytics(catalog, 'g', [], now, staleMs), []);

    // HTTP endpoint returns the exact same payload and never leaks version_id on feedback entries.
    const res = await handleApi(
      new Request('https://shell.example/api/v1/games/g/analytics', { headers: { authorization: 'Bearer link-g' } }),
      makeCtx(catalog, staleMs),
    );
    assert.equal(res.status, 200);
    const body = (await res.json()) as { gameId: string; name: string; versions: typeof batched };
    assert.equal(body.gameId, 'g');
    assert.equal(body.name, 'Game G');
    assert.deepEqual(body.versions, perVersion);

    // Verify empty version (v3, newest first) has zeroed stats and empty arrays.
    assert.equal(body.versions[0].versionId, 'g@1.2.0+c');
    assert.deepEqual(body.versions[0].matches, { total: 0, completed: 0, abandoned: 0, inProgress: 0, revoked: 0 });
    assert.deepEqual(body.versions[0].winRateBySeat, []);
    assert.deepEqual(body.versions[0].feedback, { count: 0, avgRating: null, entries: [] });
    assert.deepEqual(body.versions[0].issueReports, { count: 0, entries: [] });

    // Verify v2 feedback ordering and exact entry keys (no version_id).
    const v2Entries = body.versions[1].feedback.entries;
    assert.deepEqual(v2Entries.map((e) => e.comment), ['tie-newer-rowid', 'tie-older-rowid', 'first']);
    for (const entry of v2Entries) {
      assert.deepEqual(Object.keys(entry).sort(), ['comment', 'rating', 'seat', 'submitted']);
    }
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('GET games/:id/analytics runs constant analytics queries regardless of version count', async () => {
  for (const versionCount of [5, 25]) {
    const dir = mkdtempSync(join(tmpdir(), 'bgc-qcount-'));
    const rawDb = nodeDb(join(dir, 'catalog.sqlite'));
    const queries: string[] = [];
    const instrumentedDb: Db = {
      exec: (sql) => rawDb.exec(sql),
      one: <T>(sql: string, ...args: (string | number | null)[]) => {
        queries.push(sql);
        return rawDb.one<T>(sql, ...args);
      },
      all: <T>(sql: string, ...args: (string | number | null)[]) => {
        queries.push(sql);
        return rawDb.all<T>(sql, ...args);
      },
      run: (sql, ...args) => rawDb.run(sql, ...args),
      transaction: (fn) => rawDb.transaction(fn),
    };
    try {
      const catalog = catalogOn(instrumentedDb);
      const now = Date.now();
      rawDb.transaction(() => {
        for (let i = 0; i < versionCount; i++) {
          const vid = `g@1.0.${i}+d`;
          rawDb.run(
            'INSERT INTO versions (version_id, game_id, semver, name, digest, ui, min_seats, max_seats, ai, host_protocol, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
            vid, 'g', `1.0.${i}`, 'Game G', 'd', null, 2, 2, null, 1, now + i,
          );
          rawDb.run(
            'INSERT INTO games (game_id, link_token, latest, owner) VALUES (?, ?, ?, ?) ON CONFLICT (game_id) DO UPDATE SET latest = excluded.latest',
            'g', 'link-g', vid, null,
          );
          rawDb.run(
            'INSERT INTO tables (table_id, version_id, link_token, seats, bots, turn_seconds, created, moves, last_move, ended, winners) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
            `t-${i}`, vid, 'link-g', 2, '[]', null, now + i, 5, now + i + 1000, now + i + 1000, JSON.stringify(['s0']),
          );
          rawDb.run('INSERT INTO feedback (table_id, seat, rating, comment, submitted) VALUES (?, ?, ?, ?, ?)', `t-${i}`, 's0', 5, 'great', now + i + 2000);
        }
      });

      queries.length = 0;
      const res = await handleApi(
        new Request('https://shell.example/api/v1/games/g/analytics', { headers: { authorization: 'Bearer link-g' } }),
        makeCtx(catalog),
      );
      assert.equal(res.status, 200);
      const body = (await res.json()) as { versions: unknown[] };
      assert.equal(body.versions.length, versionCount);

      // Auth lookup (gameByLink) + latest version name lookup + 3 quota headroom lookups (setting, tablesSince, testers) + 4 analytics queries (versionsOf, tablesForGame, feedbackForGame, issueReportsForGame).
      const analyticsQueries = queries.filter(
        (sql) =>
          !sql.includes('FROM games WHERE link_token = ?') &&
          !sql.includes('FROM versions WHERE version_id = ?') &&
          !sql.includes('FROM settings WHERE k = ?') &&
          !sql.includes('FROM tables WHERE created >= ?') &&
          !sql.includes('FROM seats WHERE link_token = ?'),
      );
      assert.ok(analyticsQueries.length <= 4, `Expected at most 4 analytics queries for ${versionCount} versions, got ${analyticsQueries.length}: ${analyticsQueries.join(' | ')}`);
      assert.equal(queries.length, 9, `Expected 9 total queries for ${versionCount} versions, got ${queries.length}`);
    } finally {
      rawDb.close();
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

test('catalog read queries use secondary indexes without full table scans', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bgc-eqp-'));
  const db = nodeDb(join(dir, 'catalog.sqlite'));
  try {
    const catalog = catalogOn(db);
    const now = Date.now();
    catalog.addVersion({ version_id: 'g@1.0.0+d', game_id: 'g', semver: '1.0.0', name: 'G', digest: 'd', ui: null, min_seats: 2, max_seats: 2, ai: null }, 'link-g');
    catalog.addTable({ table_id: 't1', version_id: 'g@1.0.0+d', link_token: 'link-g', seats: 2, bots: '[]', turn_seconds: null });
    catalog.addSeat({ token: 'seat-tok', table_id: 't1', seat: 's0', nickname: 'Alice', link_token: 'link-g' });
    catalog.addFeedback({ table_id: 't1', seat: 's0', rating: 5, comment: 'fun' });
    catalog.addIssueReport({ table_id: 't1', seat: 's0', category: 'rules', note: 'overlap', seq: 2, submitted: now });

    const cases: { name: string; sql: string; args: (string | number)[]; noTempBTree?: boolean }[] = [
      { name: 'versionsOf', sql: 'SELECT * FROM versions WHERE game_id = ? ORDER BY created DESC, rowid DESC', args: ['g'], noTempBTree: true },
      { name: 'tablesFor', sql: 'SELECT * FROM tables WHERE version_id = ? ORDER BY created', args: ['g@1.0.0+d'], noTempBTree: true },
      { name: 'tablesOn', sql: 'SELECT table_id FROM tables WHERE version_id = ?', args: ['g@1.0.0+d'] },
      { name: 'tablesSince', sql: 'SELECT COUNT(*) AS n FROM tables WHERE created >= ?', args: [now - 1000] },
      { name: 'testers', sql: 'SELECT COUNT(DISTINCT COALESCE(tester_id, token)) AS n FROM seats WHERE link_token = ?', args: ['link-g'] },
      { name: 'tablesForGame', sql: 'SELECT t.* FROM tables t JOIN versions v ON v.version_id = t.version_id WHERE v.game_id = ? ORDER BY t.created', args: ['g'] },
      {
        name: 'feedbackForGame',
        sql: 'SELECT t.version_id, f.seat, f.rating, f.comment, f.submitted FROM feedback f JOIN tables t ON t.table_id = f.table_id JOIN versions v ON v.version_id = t.version_id WHERE v.game_id = ? ORDER BY f.submitted DESC, f.rowid DESC',
        args: ['g'],
      },
      {
        name: 'feedbackOn',
        sql: 'SELECT f.seat, f.rating, f.comment, f.submitted FROM feedback f JOIN tables t ON t.table_id = f.table_id WHERE t.version_id = ? ORDER BY f.submitted DESC, f.rowid DESC',
        args: ['g@1.0.0+d'],
      },
      {
        name: 'issueReportCountForSeat',
        sql: 'SELECT COUNT(*) AS n FROM issue_reports WHERE table_id = ? AND seat = ? AND submitted >= ?',
        args: ['t1', 's0', now - 1000],
      },
      {
        name: 'issueReportsOn',
        sql: 'SELECT r.id, r.table_id, r.seat, r.category, r.note, r.seq, r.submitted FROM issue_reports r JOIN tables t ON t.table_id = r.table_id WHERE t.version_id = ? ORDER BY r.submitted DESC, r.id DESC',
        args: ['g@1.0.0+d'],
      },
      {
        name: 'issueReportsForGame',
        sql: 'SELECT t.version_id, r.id, r.table_id, r.seat, r.category, r.note, r.seq, r.submitted FROM issue_reports r JOIN tables t ON t.table_id = r.table_id JOIN versions v ON v.version_id = t.version_id WHERE v.game_id = ? ORDER BY r.submitted DESC, r.id DESC',
        args: ['g'],
      },
    ];

    for (const c of cases) {
      const plan = db.all<{ detail: string }>(`EXPLAIN QUERY PLAN ${c.sql}`, ...c.args).map((r) => r.detail);
      for (const detail of plan) {
        assert.doesNotMatch(detail, /\bSCAN\b/, `${c.name} performed a full table scan: ${plan.join(' ; ')}`);
        if (c.noTempBTree) {
          assert.doesNotMatch(detail, /USE TEMP B-TREE FOR ORDER BY/, `${c.name} used a temp B-tree for ORDER BY: ${plan.join(' ; ')}`);
        }
      }
    }
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('public table directory enforces public_listed, filters closed/private/full/revoked tables, and never leaks tokens', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bgc-public-dir-'));
  const db = nodeDb(join(dir, 'catalog.sqlite'));
  try {
    const catalog = catalogOn(db);
    // Cleared first-party games get public_listed = 1 automatically; third-party prototypes stay unlisted (0).
    catalog.addVersion({ version_id: 'hearts@1.0.0+h1', game_id: 'hearts', semver: '1.0.0', name: 'Hearts', digest: 'h1', ui: null, min_seats: 4, max_seats: 4, ai: null }, 'link-hearts');
    catalog.addVersion({ version_id: 'hex@1.0.0+x1', game_id: 'hex', semver: '1.0.0', name: 'Hex', digest: 'x1', ui: null, min_seats: 2, max_seats: 2, ai: null }, 'link-hex');
    catalog.addVersion({ version_id: 'terraces@1.0.0+t1', game_id: 'terraces', semver: '1.0.0', name: 'Terraces', digest: 't1', ui: null, min_seats: 2, max_seats: 4, ai: null }, 'link-terraces');
    catalog.addVersion({ version_id: 'secret-proto@1.0.0+p1', game_id: 'secret-proto', semver: '1.0.0', name: 'Secret Proto', digest: 'p1', ui: null, min_seats: 2, max_seats: 4, ai: null }, 'link-proto');

    const ctx = makeCtx(catalog);
    ctx.budget.maxRooms = 20;
    const call = (method: string, path: string, body?: unknown) =>
      handleApi(new Request(`https://shell.example/api/v1/${path}`, {
        method,
        headers: body === undefined ? {} : { 'content-type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      }), ctx);

    // 1. Unlisted third-party game is rejected with HTTP 403 when requesting visibility: "public" and leaves no orphaned table.
    const forbidden = await call('POST', 'tables', { linkToken: 'link-proto', seats: 2, bots: [], visibility: 'public' });
    assert.equal(forbidden.status, 403);
    const forbiddenBody = await forbidden.json();
    assert.equal(forbiddenBody.code, 'PUBLIC_LISTING_NOT_ALLOWED');
    assert.equal(catalog.tableCount(), 0);

    // Invalid visibility is rejected with HTTP 400.
    const badVis = await call('POST', 'tables', { linkToken: 'link-hearts', seats: 4, bots: [], visibility: 'unlisted' });
    assert.equal(badVis.status, 400);

    // Non-public GET /tables remains 404.
    assert.equal((await call('GET', 'tables')).status, 404);
    assert.equal((await call('GET', 'tables?visibility=private')).status, 404);

    // 2. Create public and private tables for cleared games.
    const heartsOpen = await (await call('POST', 'tables', { linkToken: 'link-hearts', seats: 4, bots: [3], turnSeconds: 60, visibility: 'public' })).json();
    assert.equal(heartsOpen.visibility, 'public');
    const heartsHost = await (await call('POST', `tables/${heartsOpen.tableId}/join`, { nickname: 'Maya', testerId: 'tester-maya' })).json();

    const heartsPrivate = await (await call('POST', 'tables', { linkToken: 'link-hearts', seats: 4, bots: [], visibility: 'private' })).json();
    await call('POST', `tables/${heartsPrivate.tableId}/join`, { nickname: 'PrivateHost' });

    const hexFull = await (await call('POST', 'tables', { linkToken: 'link-hex', seats: 2, bots: [], visibility: 'public' })).json();
    await call('POST', `tables/${hexFull.tableId}/join`, { nickname: 'P1' });
    await call('POST', `tables/${hexFull.tableId}/join`, { nickname: 'P2' });

    const hexOpen = await (await call('POST', 'tables', { linkToken: 'link-hex', seats: 2, bots: [], turnSeconds: 30, visibility: 'public' })).json();
    await call('POST', `tables/${hexOpen.tableId}/join`, { nickname: 'Priya' });

    const terracesEnded = await (await call('POST', 'tables', { linkToken: 'link-terraces', seats: 4, bots: [], visibility: 'public' })).json();
    await call('POST', `tables/${terracesEnded.tableId}/join`, { nickname: 'Liam' });
    catalog.recordMoves(terracesEnded.tableId, 12, ['s0'], Date.now());

    // 3. GET /api/v1/tables?visibility=public returns only open, unfinished, unrevoked public tables newest first.
    const listRes = await call('GET', 'tables?visibility=public');
    assert.equal(listRes.status, 200);
    const listBody = await listRes.json();
    assert.deepEqual(listBody.tables.map((t: any) => t.tableId), [hexOpen.tableId, heartsOpen.tableId]);

    const heartsItem = listBody.tables.find((t: any) => t.tableId === heartsOpen.tableId);
    assert.equal(heartsItem.gameId, 'hearts');
    assert.equal(heartsItem.gameName, 'Hearts');
    assert.equal(heartsItem.seats, 4);
    assert.equal(heartsItem.humanSeatsTaken, 1);
    assert.equal(heartsItem.botCount, 1);
    assert.equal(heartsItem.openHumanSeats, 2);
    assert.equal(heartsItem.hostNickname, 'Maya');
    assert.equal(heartsItem.turnSeconds, 60);
    assert.equal(typeof heartsItem.created, 'number');
    assert.equal(heartsItem.joinUrl, `https://shell.example/t/${heartsOpen.tableId}`);
    // Guardrail: never expose seat tokens, linkToken, or testerId.
    const serialized = JSON.stringify(listBody);
    assert.equal(serialized.includes(heartsHost.token), false);
    assert.equal(serialized.includes('link-hearts'), false);
    assert.equal(serialized.includes('tester-maya'), false);

    // Optional gameId filter works.
    const filtered = await (await call('GET', 'tables?visibility=public&gameId=hearts')).json();
    assert.deepEqual(filtered.tables.map((t: any) => t.tableId), [heartsOpen.tableId]);

    // 4. GET /api/v1/links/:id returns publicListed and openTables with accurate open seat counts.
    const heartsLink = await (await call('GET', 'links/link-hearts')).json();
    assert.equal(heartsLink.publicListed, true);
    assert.deepEqual(heartsLink.openTables.map((t: any) => t.tableId), [heartsPrivate.tableId, heartsOpen.tableId]);
    assert.equal(heartsLink.openTables.find((t: any) => t.tableId === heartsOpen.tableId).openHumanSeats, 2);

    const protoLink = await (await call('GET', 'links/link-proto')).json();
    assert.equal(protoLink.publicListed, false);
    assert.deepEqual(protoLink.openTables, []);

    // 5. Full table recovery: 409 TABLE_FULL and GET /tables/:id both point to an open table on the same link.
    const fullJoin = await call('POST', `tables/${hexFull.tableId}/join`, { nickname: 'Latecomer' });
    assert.equal(fullJoin.status, 409);
    const fullJoinBody = await fullJoin.json();
    assert.equal(fullJoinBody.code, 'TABLE_FULL');
    assert.equal(fullJoinBody.openTableId, hexOpen.tableId);

    const fullMeta = await (await call('GET', `tables/${hexFull.tableId}`)).json();
    assert.equal(fullMeta.openTableId, hexOpen.tableId);

    // 6. Revoking a version immediately removes its tables from GET /tables?visibility=public.
    catalog.revoke('hex@1.0.0+x1', 'maintenance');
    const afterRevoke = await (await call('GET', 'tables?visibility=public')).json();
    assert.deepEqual(afterRevoke.tables.map((t: any) => t.tableId), [heartsOpen.tableId]);

    // 7. Admin-cleared title via setPublicListed can create public tables.
    assert.equal(catalog.setPublicListed('secret-proto', true), true);
    const clearedNow = await call('POST', 'tables', { linkToken: 'link-proto', seats: 2, bots: [], visibility: 'public' });
    assert.equal(clearedNow.status, 200);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
