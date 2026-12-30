// The API handlers are plain fetch handlers over a catalogue `Db`, with no Node server: what lets the hosted host
// share them (ticket 58).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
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
  let onRoom: ((op: string) => Promise<void>) | undefined;
  let botSeats: string[] | null = [];
  try {
    const catalog = catalogOn(db);
    catalog.addVersion({ version_id: 'g@1.0.0+d', game_id: 'g', semver: '1.0.0', name: 'G', digest: 'd', ui: null, min_seats: 2, max_seats: 3, ai: null }, 'link1');
    const ctx: ApiCtx = {
      catalog,
      bucket: { put: async () => {} },
      room: async (tableId, op, body) => {
        roomOps.push({ tableId, op, body });
        await onRoom?.(op);
        if (op === 'bots') return botSeats ? { status: 200, body: { bots: botSeats } } : { status: 500, body: { error: 'down' } };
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

    // Redeem by 6-char code (case/punctuation insensitive), even after a couple of failed attempts.
    const mint2 = await (await call('POST', `tables/${tableId}/reclaim-token`, { token: reclaimed.token })).json();
    const byCode = await call('POST', `tables/${tableId}/reclaim`, { code: mint2.code.toLowerCase().replace('-', ' ') });
    assert.equal(byCode.status, 200);
    const reclaimed2 = await byCode.json();
    assert.equal(reclaimed2.seat, 's1');
    assert.notEqual(reclaimed2.token, reclaimed.token);

    // Minting a second token for s1 revokes the first unredeemed token/code for s1 without affecting s0's active token.
    const hostMint = await (await call('POST', `tables/${tableId}/reclaim-token`, { token: host.token })).json();
    const staleMint = await (await call('POST', `tables/${tableId}/reclaim-token`, { token: reclaimed2.token })).json();
    const newerMint = await (await call('POST', `tables/${tableId}/reclaim-token`, { token: reclaimed2.token })).json();
    assert.equal((await call('POST', `tables/${tableId}/reclaim`, { token: staleMint.reclaimToken })).status, 403);
    assert.equal((await call('POST', `tables/${tableId}/reclaim`, { code: staleMint.code })).status, 403);
    const newerRedeem = await call('POST', `tables/${tableId}/reclaim`, { token: newerMint.reclaimToken });
    assert.equal(newerRedeem.status, 200);
    const reclaimed3 = await newerRedeem.json();
    assert.equal(reclaimed3.seat, 's1');
    // s0's active reclaim token is still valid (redeem and keep updated host token).
    const hostRedeem = await call('POST', `tables/${tableId}/reclaim`, { token: hostMint.reclaimToken });
    assert.equal(hostRedeem.status, 200);
    const hostAfter = await hostRedeem.json();
    assert.equal(hostAfter.seat, 's0');

    // Non-host (s1) cannot reissue a seat link.
    assert.equal((await call('POST', `tables/${tableId}/seats/s0/reissue`, { token: reclaimed3.token })).status, 403);
    // Host cannot reissue a bot seat.
    assert.equal((await call('POST', `tables/${tableId}/seats/s2/reissue`, { token: hostAfter.token })).status, 400);
    // Host cannot reissue an unoccupied seat.
    assert.equal((await call('POST', `tables/${tableId}/seats/s9/reissue`, { token: hostAfter.token })).status, 404);

    // Host (s0) reissues a recovery link for s1: revokes any prior unredeemed token, rotates s1's token, and disconnects stale sockets.
    const preReissueMint = await (await call('POST', `tables/${tableId}/reclaim-token`, { token: reclaimed3.token })).json();
    roomOps.length = 0;
    const reissueRes = await call('POST', `tables/${tableId}/seats/s1/reissue`, { token: hostAfter.token });
    assert.equal(reissueRes.status, 200);
    const reissued = await reissueRes.json();
    assert.equal(reissued.seat, 's1');
    assert.equal(reissued.nickname, 'Leo');
    assert.equal(catalog.seatFor(tableId, reclaimed3.token), undefined);
    assert.ok(roomOps.some((o) => o.tableId === tableId && o.op === 'disconnect' && o.body?.seat === 's1'));

    // Pre-reissue token and code are revoked (403) and cannot invalidate the host-reissued token.
    assert.equal((await call('POST', `tables/${tableId}/reclaim`, { token: preReissueMint.reclaimToken })).status, 403);
    assert.equal((await call('POST', `tables/${tableId}/reclaim`, { code: preReissueMint.code })).status, 403);

    // Locked-out player redeems the host-reissued link and gets a working seat token.
    const finalRes = await call('POST', `tables/${tableId}/reclaim`, { token: reissued.reclaimToken });
    assert.equal(finalRes.status, 200);
    let finalSeat = await finalRes.json();
    assert.equal(finalSeat.seat, 's1');
    assert.equal(catalog.seatFor(tableId, finalSeat.token), 's1');

    // The player redeems the link they already had while a reissue waits on the room: only the reissued link wins.
    const raced = await (await call('POST', `tables/${tableId}/reclaim-token`, { token: finalSeat.token })).json();
    let early: { token: string } | undefined;
    onRoom = async (op) => {
      if (op !== 'bots' || early) return;
      onRoom = undefined;
      early = await (await call('POST', `tables/${tableId}/reclaim`, { token: raced.reclaimToken })).json();
    };
    const second = await (await call('POST', `tables/${tableId}/seats/s1/reissue`, { token: hostAfter.token })).json();
    onRoom = undefined;
    assert.equal(catalog.seatFor(tableId, early!.token), undefined);
    finalSeat = await (await call('POST', `tables/${tableId}/reclaim`, { token: second.reclaimToken })).json();
    assert.equal(catalog.seatFor(tableId, finalSeat.token), 's1');

    // Per-table failed-attempt rate limit: 10 failed guesses on a fresh table return 403, then subsequent guesses return 429 without affecting other tables.
    const created2 = await (await call('POST', 'tables', { linkToken: 'link1', seats: 2, bots: [] })).json();
    const tableId2 = created2.tableId as string;
    const t2Host = await (await call('POST', `tables/${tableId2}/join`, { nickname: 'Sam' })).json();
    const t2Mint = await (await call('POST', `tables/${tableId2}/reclaim-token`, { token: t2Host.token })).json();
    let status403 = 0;
    let status429 = 0;
    for (let i = 0; i < 15; i++) {
      const r = await call('POST', `tables/${tableId2}/reclaim`, { code: `AAA-${String(i + 10).padStart(3, '2')}` });
      if (r.status === 403) status403++;
      else if (r.status === 429) status429++;
      else assert.fail(`Unexpected status ${r.status} on invalid reclaim guess #${i}`);
    }
    assert.equal(status403, 10);
    assert.equal(status429, 5);
    // Even the valid token is throttled on the locked-out table until the window passes.
    assert.equal((await call('POST', `tables/${tableId2}/reclaim`, { code: t2Mint.code })).status, 429);
    // Guessing codes can't lock a player out: their link still works.
    assert.equal((await call('POST', `tables/${tableId2}/reclaim`, { token: t2Mint.reclaimToken })).status, 200);
    // Another table is unaffected by tableId2's rate limit.
    const t1FreshMint = await (await call('POST', `tables/${tableId}/reclaim-token`, { token: finalSeat.token })).json();
    finalSeat = await (await call('POST', `tables/${tableId}/reclaim`, { token: t1FreshMint.reclaimToken })).json();
    assert.equal(finalSeat.seat, 's1');

    // The room's word on who still plays comes first. Without it, no seat credential is made or used.
    const held = await (await call('POST', `tables/${tableId}/reclaim-token`, { token: hostAfter.token })).json();
    botSeats = null;
    assert.equal((await call('POST', `tables/${tableId}/reclaim-token`, { token: hostAfter.token })).status, 503);
    assert.equal((await call('POST', `tables/${tableId}/reclaim`, { token: held.reclaimToken })).status, 503);
    assert.equal((await call('POST', `tables/${tableId}/seats/s1/reissue`, { token: hostAfter.token })).status, 503);
    // A bot took the host's seat and its report never arrived: the host can neither reissue a seat nor come back.
    botSeats = ['s0'];
    assert.equal((await call('POST', `tables/${tableId}/seats/s1/reissue`, { token: hostAfter.token })).status, 403);
    assert.equal((await call('POST', `tables/${tableId}/reclaim`, { token: held.reclaimToken })).status, 403);
    assert.equal(catalog.seatFor(tableId, finalSeat.token), 's1');
    // Expired attempt rows are pruned during cleanup.
    const oldTs = Date.now() - 20 * 60 * 1000;
    catalog.recordReclaimAttempt('expired-table', oldTs);
    assert.equal(catalog.reclaimAttemptCount('expired-table', Date.now() - 15 * 60 * 1000), 0);
    catalog.addReclaimToken({
      token_hash: 'prune-check-tok',
      code_hash: 'prune-check-code',
      table_id: 'expired-table',
      seat: 's0',
      expires: Date.now() + 60_000,
    });
    assert.equal(catalog.reclaimAttemptCount('expired-table', 0), 0);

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
    let rematchSeatToken = '';
    for (let i = 6; i <= 50; i++) {
      if ((i - 6) % 5 === 0) {
        const t = await call('POST', 'tables', { linkToken: 'link1', seats: 5, bots: [], testerId: `tester-${i}` });
        assert.equal(t.status, 200);
        openTableId = (await t.json()).tableId;
      }
      const j = await call('POST', `tables/${openTableId}/join`, { nickname: `p${i}`, testerId: `tester-${i}` });
      assert.equal(j.status, 200);
      rematchSeatToken = (await j.json()).token;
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
    assert.doesNotMatch(blockedBody.error, /Phase 1/i);
    assert.match(blockedBody.resetsAt, /^\d{4}-\d{2}-01T00:00:00\.000Z$/);
    assert.equal(blockedBody.openTableId, returningTableId);
    assert.equal(catalog.tablesSince(monthStart), tablesBefore403, 'failed 403 start never increments monthly table counter');

    // Joining as a 51st tester also returns 403 TESTER_CAP_REACHED without internal Phase 1 wording.
    const blockedJoin = await call('POST', `tables/${returningTableId}/join`, { nickname: 'newbie', testerId: 'tester-51' });
    assert.equal(blockedJoin.status, 403);
    const blockedJoinBody = await blockedJoin.json();
    assert.equal(blockedJoinBody.code, 'TESTER_CAP_REACHED');
    assert.doesNotMatch(blockedJoinBody.error, /Phase 1/i);

    // Joining a full table as a returning tester returns 409 TABLE_FULL with openTableId pointing at another open table.
    const fullTableJoin = await call('POST', `tables/${openTableId}/join`, { nickname: 'back', testerId: returningIds[0] });
    assert.equal(fullTableJoin.status, 409);
    const fullBody = await fullTableJoin.json();
    assert.equal(fullBody.code, 'TABLE_FULL');
    assert.equal(fullBody.openTableId, returningTableId);

    // Rematch non-quota errors (403 unseated, 409 unfinished) omit quota codes; rematch 429 includes MONTHLY_TABLE_CAP_REACHED, resetsAt, openTableId.
    const rematchUnseated = await call('POST', `tables/${openTableId}/rematch`, { token: 'not-a-seat' });
    assert.equal(rematchUnseated.status, 403);
    assert.equal((await rematchUnseated.json()).code, undefined);

    const rematchUnfinished = await call('POST', `tables/${openTableId}/rematch`, { token: rematchSeatToken });
    assert.equal(rematchUnfinished.status, 409);
    assert.equal((await rematchUnfinished.json()).code, undefined);

    catalog.recordMoves(openTableId, 1, ['s0'], Date.now());

    // Monthly table cap returns 429 MONTHLY_TABLE_CAP_REACHED with resetsAt and openTableId on both POST tables and POST tables/:id/rematch.
    const setLimit = await call('POST', 'limits', { monthlyTables: tablesBefore403 }, { authorization: 'Bearer secret' });
    assert.equal(setLimit.status, 200);
    const cappedStart = await call('POST', 'tables', { linkToken: 'link1', seats: 2, bots: [], testerId: returningIds[0] });
    assert.equal(cappedStart.status, 429);
    const cappedBody = await cappedStart.json();
    assert.equal(cappedBody.code, 'MONTHLY_TABLE_CAP_REACHED');
    assert.match(cappedBody.resetsAt, /^\d{4}-\d{2}-01T00:00:00\.000Z$/);
    assert.equal(cappedBody.openTableId, returningTableId);

    const cappedRematch = await call('POST', `tables/${openTableId}/rematch`, { token: rematchSeatToken });
    assert.equal(cappedRematch.status, 429);
    const cappedRematchBody = await cappedRematch.json();
    assert.equal(cappedRematchBody.code, 'MONTHLY_TABLE_CAP_REACHED');
    assert.match(cappedRematchBody.resetsAt, /^\d{4}-\d{2}-01T00:00:00\.000Z$/);
    assert.equal(cappedRematchBody.openTableId, returningTableId);

    // The local budget guard counts tables for good, so its refusal names no reset date.
    const budgetRematch = await handleApi(
      new Request(`https://api.example/api/v1/tables/${openTableId}/rematch`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ token: rematchSeatToken }),
      }),
      { ...ctx, hosted: undefined, budget: { maxRooms: 1, maxBundleBytes: 100 } },
    );
    assert.equal(budgetRematch.status, 429);
    const budgetRematchBody = await budgetRematch.json();
    assert.equal(budgetRematchBody.code, 'TABLE_CEILING_REACHED');
    assert.equal(budgetRematchBody.resetsAt, undefined);
    assert.equal(budgetRematchBody.openTableId, returningTableId);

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

    // The host admin can raise the tester limit: the 51st player then starts a table, and the monthly limit is left as it was.
    const secret = { authorization: 'Bearer secret' };
    assert.equal((await call('POST', 'limits', { testersPerLink: 51 })).status, 403, 'only the admin sets it');
    assert.equal((await call('POST', 'limits', {}, secret)).status, 400);
    assert.equal((await call('POST', 'limits', { testersPerLink: -1 }, secret)).status, 400);
    const raised = await call('POST', 'limits', { testersPerLink: 51 }, secret);
    const { rates: _rates, keepDays: _keepDays, ...caps } = await raised.json();
    assert.deepEqual(caps, { monthlyTables: tablesBefore403, testersPerLink: 51 });
    assert.equal((await call('POST', `tables/${returningTableId}/join`, { nickname: 'newbie', testerId: 'tester-51' })).status, 200);
    const refused = await call('POST', 'tables', { linkToken: 'link1', seats: 2, bots: [], testerId: 'tester-52' });
    assert.equal(refused.status, 403);
    assert.match((await refused.json()).error, /51-tester/);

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

test('GET versions/:id/rules.js is not served and GET tables/:id/replay/frame forwards move/seat and enforces revocation', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bgc-api-replay-frame-'));
  const db = nodeDb(join(dir, 'catalog.sqlite'));
  try {
    const catalog = catalogOn(db);
    const versionId = 'hearts@1.0.0+abc';
    const tableId = '0123456789abcdef0123456789abcdef';
    const adminSecret = 'test-admin-secret';
    catalog.addVersion({ version_id: versionId, game_id: 'hearts', semver: '1.0.0', name: 'Hearts', digest: 'abc', ui: null, min_seats: 4, max_seats: 4, ai: null }, 'link1');
    catalog.addTable({ table_id: tableId, version_id: versionId, link_token: 'link1', seats: 4, bots: '[0,1,2,3]', bot_difficulty: null, turn_seconds: null });
    const roomCalls: string[] = [];
    const ctx: ApiCtx = {
      catalog,
      bucket: { put: async () => {} },
      room: async (_tid, op) => {
        roomCalls.push(op);
        return { status: 200, body: { moveIndex: 5, totalMoves: 20, frame: { seq: 5 } } };
      },
      admit: async () => ({ problems: [], moves: 0, matches: 0 }),
      shellUrl: 'https://shell.example',
      sandboxUrl: 'https://frames.example',
      budget: { maxRooms: 2, maxBundleBytes: 100 },
      analyticsStaleMs: 1,
      hosted: { adminSecret },
    };
    const call = (method: string, path: string, body?: unknown, headers?: Record<string, string>) =>
      handleApi(
        new Request(`https://shell.example/api/v1/${path}`, {
          method,
          headers: body === undefined ? headers : { 'content-type': 'application/json', ...headers },
          body: body === undefined ? undefined : JSON.stringify(body),
        }),
        ctx,
      );

    // Designer rules must never be served to browsers on the shell origin.
    const rulesRes = await call('GET', `versions/${encodeURIComponent(versionId)}/rules.js`);
    assert.equal(rulesRes.status, 404);

    // Sandboxed replay frame route forwards move and seat to the room.
    const okRes = await call('GET', `tables/${tableId}/replay/frame?move=5&seat=s0`);
    assert.equal(okRes.status, 200);
    assert.equal(roomCalls.at(-1), 'replayframe?move=5&seat=s0');

    const revokeRes = await call('POST', `versions/${encodeURIComponent(versionId)}/revoke`, { reason: 'withdrawn' }, { authorization: `Bearer ${adminSecret}` });
    assert.equal(revokeRes.status, 200);

    const revokedRes = await call('GET', `tables/${tableId}/replay/frame?move=0`);
    assert.equal(revokedRes.status, 410);

    const adminRes = await call('GET', `tables/${tableId}/replay/frame?move=0`, undefined, { authorization: `Bearer ${adminSecret}` });
    assert.equal(adminRes.status, 200);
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

      // Auth lookup (gameByLink) + latest version name lookup + 4 quota headroom lookups (two settings, tablesSince, testers) + 4 analytics queries (versionsOf, tablesForGame, feedbackForGame, issueReportsForGame).
      const analyticsQueries = queries.filter(
        (sql) =>
          !sql.includes('FROM games WHERE link_token = ?') &&
          !sql.includes('FROM versions WHERE version_id = ?') &&
          !sql.includes('FROM settings WHERE k = ?') &&
          !sql.includes('FROM tables WHERE created >= ?') &&
          !sql.includes('FROM seats WHERE link_token = ?'),
      );
      assert.ok(analyticsQueries.length <= 4, `Expected at most 4 analytics queries for ${versionCount} versions, got ${analyticsQueries.length}: ${analyticsQueries.join(' | ')}`);
      assert.equal(queries.length, 10, `Expected 10 total queries for ${versionCount} versions, got ${queries.length}`);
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
    catalog.addWaitlist({ contact: 'probe@example.com', tier: 'creator_pro', now }, { maxRows: 10, rateLimit: 10, windowMs: 1000 });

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
        name: 'reclaimAttemptCount',
        sql: 'SELECT COUNT(*) AS n FROM reclaim_attempts WHERE table_id = ? AND attempted >= ?',
        args: ['t1', now - 1000],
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
      {
        name: 'waitlistSince',
        sql: 'SELECT COUNT(*) AS n FROM waitlist WHERE created >= ?',
        args: [now - 1000],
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

test('public table directory lists only games cleared by name, filters closed/private/full/revoked tables, and never leaks tokens', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bgc-public-dir-'));
  const db = nodeDb(join(dir, 'catalog.sqlite'));
  try {
    const catalog = catalogOn(db);
    // Our own games are cleared under their own names; third-party prototypes stay unlisted.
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
    assert.deepEqual(heartsLink.openTables.map((t: any) => t.tableId), [heartsOpen.tableId], 'a private table is not offered to everyone with the game link');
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

    // 7. A public table keeps the creator's link token to itself; a private one still gives it to whoever was invited.
    const publicMeta = await (await call('GET', `tables/${heartsOpen.tableId}`)).json();
    assert.equal(publicMeta.visibility, 'public');
    assert.equal('linkToken' in publicMeta, false);
    assert.equal((await (await call('GET', `tables/${heartsPrivate.tableId}`)).json()).linkToken, 'link-hearts');

    // 8. A table appears once its host is seated, so no stranger can take the host's seat.
    const listed = async () => (await (await call('GET', 'tables?visibility=public')).json()).tables.map((t: any) => t.tableId);
    const unhosted = await (await call('POST', 'tables', { linkToken: 'link-hearts', seats: 4, bots: [0], visibility: 'public' })).json();
    assert.equal((await listed()).includes(unhosted.tableId), false);
    const host = await (await call('POST', `tables/${unhosted.tableId}/join`, { nickname: 'Host' })).json();
    assert.equal(host.seat, 's1', 'the first seat no bot has');
    assert.equal((await listed()).includes(unhosted.tableId), true);

    // 9. A rematch belongs to the players of the match before it.
    catalog.recordMoves(heartsOpen.tableId, 52, ['s0'], Date.now());
    const rematch = await (await call('POST', `tables/${heartsOpen.tableId}/rematch`, { token: heartsHost.token })).json();
    assert.equal((await (await call('GET', `tables/${rematch.tableId}`)).json()).visibility, 'private');

    // 10. The host admin clears one name. A version under another name drops off, and its open tables with it.
    const hosted: ApiCtx = { ...ctx, hosted: { adminSecret: 'admin-secret' } };
    const clear = (body: unknown, secret = 'admin-secret') =>
      handleApi(new Request('https://shell.example/api/v1/games/secret-proto/listing', {
        method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${secret}` }, body: JSON.stringify(body),
      }), hosted);
    assert.equal((await clear({ listed: true }, 'someone-else')).status, 403);
    assert.equal((await call('POST', 'games/secret-proto/listing', { listed: true })).status, 403, 'the Reference host has no admin');
    assert.equal((await clear({ listed: 'yes' })).status, 400);
    assert.deepEqual(await (await clear({ listed: true })).json(), { gameId: 'secret-proto', listedName: 'Secret Proto' });
    const cleared = await (await call('POST', 'tables', { linkToken: 'link-proto', seats: 2, bots: [], visibility: 'public' })).json();
    await call('POST', `tables/${cleared.tableId}/join`, { nickname: 'Noor' });
    assert.equal((await listed()).includes(cleared.tableId), true);
    catalog.addVersion({ version_id: 'secret-proto@1.1.0+p2', game_id: 'secret-proto', semver: '1.1.0', name: 'Someone Else\'s Trademark', digest: 'p2', ui: null, min_seats: 2, max_seats: 4, ai: null }, 'unused');
    assert.equal((await call('POST', 'tables', { linkToken: 'link-proto', seats: 2, bots: [], visibility: 'public' })).status, 403);
    assert.equal((await (await call('GET', 'links/link-proto')).json()).publicListed, false);
    await clear({ listed: false });
    assert.equal((await listed()).includes(cleared.tableId), false);

    // 11. Strangers are not offered a table nobody filled in a day.
    assert.equal(catalog.openPublicTables(null, Date.now() + 25 * 60 * 60 * 1000).length, 0);

    // A player who leaves the lobby keeps a row for their nickname, but a bot has the seat: it counts once.
    const left = await (await call('POST', 'tables', { linkToken: 'link-hearts', seats: 4, bots: [], visibility: 'public' })).json();
    for (const nickname of ['Ines', 'Omar']) await call('POST', `tables/${left.tableId}/join`, { nickname });
    catalog.seatsToBots(left.tableId, ['s1']);
    const leftItem = (await (await call('GET', 'tables?visibility=public')).json()).tables.find((t: any) => t.tableId === left.tableId);
    assert.deepEqual([leftItem.humanSeatsTaken, leftItem.botCount, leftItem.openHumanSeats], [1, 1, 2]);

    // A game with no owner is the host's own. A Designer who pushed to it would take its link and its listing.
    catalog.addDesigner('designer-1', 'Dee', createHash('sha256').update('dee-token').digest('hex'));
    const takeover = await handleApi(new Request('https://shell.example/api/v1/publish', {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer dee-token' },
      body: JSON.stringify({ manifest: { id: 'hearts', name: 'Hearts', version: '9.0.0', minSeats: 4, maxSeats: 4, licence: 'MIT', assetLicences: ['CC0-1.0'], ai: { art: 'none', audio: 'none', text: 'none', code: 'none' } }, files: { 'rules.js': btoa('x') } }),
    }), hosted);
    assert.equal(takeover.status, 403, await takeover.clone().text());
    assert.match((await takeover.json()).error, /already taken/);

    // 12. A Designer who takes one of our game ids first is not cleared with it.
    const other = nodeDb(join(dir, 'other.sqlite'));
    const theirs = catalogOn(other);
    theirs.addVersion({ version_id: 'hearts@1.0.0+z1', game_id: 'hearts', semver: '1.0.0', name: 'Hearts', digest: 'z1', ui: null, min_seats: 4, max_seats: 4, ai: null }, 'link-theirs', 'designer-1');
    assert.equal(theirs.game('hearts')!.listed_name, null);
    other.close();
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('leave, expel, and abandon revoke seat tokens and reclaim tokens, reject departed REST calls, and preserve tester accounting', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bgc-revoke-seat-'));
  const db = nodeDb(join(dir, 'catalog.sqlite'));
  const roomOps: { tableId: string; op: string; body: any }[] = [];
  try {
    const catalog = catalogOn(db);
    catalog.addVersion({ version_id: 'g@1.0.0+d', game_id: 'g', semver: '1.0.0', name: 'G', digest: 'd', ui: null, min_seats: 2, max_seats: 3, ai: null }, 'link-rev');
    const ctx: ApiCtx = {
      catalog,
      bucket: { put: async () => {} },
      room: async (tableId, op, body) => {
        roomOps.push({ tableId, op, body });
        if (op === 'bots') return { status: 200, body: { bots: [] } };
        return { status: 200, body: { ok: true } };
      },
      admit: async () => ({ problems: [], moves: 0, matches: 0 }),
      shellUrl: 'https://shell.example',
      sandboxUrl: 'https://frames.example',
      budget: { maxRooms: 10, maxBundleBytes: 100 },
      analyticsStaleMs: 60_000,
    };
    const call = (method: string, path: string, body?: unknown) =>
      handleApi(new Request(`https://shell.example/api/v1/${path}`, {
        method,
        body: body === undefined ? undefined : JSON.stringify(body),
      }), ctx);

    for (const mode of ['leave', 'expel', 'abandon'] as const) {
      const created = await (await call('POST', 'tables', { linkToken: 'link-rev', seats: 2, bots: [] })).json() as { tableId: string };
      const tableId = created.tableId;
      const testerId = `tester-${mode}-s0`;
      const s0 = await (await call('POST', `tables/${tableId}/join`, { nickname: 'Host', testerId })).json() as { seat: string; token: string };
      const s1 = await (await call('POST', `tables/${tableId}/join`, { nickname: 'Guest', testerId: `tester-${mode}-s1` })).json() as { seat: string; token: string };
      const testersBefore = catalog.testers('link-rev');

      // Mint a reclaim token + code for s0 before s0 transitions to a bot.
      const mintedRes = await call('POST', `tables/${tableId}/reclaim-token`, { token: s0.token });
      assert.equal(mintedRes.status, 200);
      const minted = await mintedRes.json() as { reclaimToken: string; code: string };

      // Transition s0 to a bot via leave, expel, or abandon.
      roomOps.length = 0;
      if (mode === 'leave') {
        assert.equal((await call('POST', `tables/${tableId}/leave`, { token: s0.token })).status, 200);
      } else if (mode === 'expel') {
        assert.equal((await call('POST', `tables/${tableId}/expel`, { token: s1.token, seat: 's0' })).status, 200);
      } else {
        assert.equal((await call('POST', `tables/${tableId}/abandon`, { token: s0.token })).status, 200);
      }

      // Seat row, nickname display, tester quota, and full-table join guard remain intact.
      assert.equal(catalog.testers('link-rev'), testersBefore, `${mode}: tester count preserved`);
      assert.equal(catalog.hasTester('link-rev', testerId), true, `${mode}: hasTester preserved`);
      assert.equal(catalog.seatsAt(tableId).length, 2, `${mode}: seatsAt row preserved`);
      const tableInfo = await (await call('GET', `tables/${tableId}`)).json() as any;
      assert.equal(tableInfo.seats[0].bot, true, `${mode}: s0 marked as bot`);
      assert.equal(tableInfo.seats[0].nickname, 'Host', `${mode}: s0 nickname preserved`);
      assert.equal((await call('POST', `tables/${tableId}/join`, { nickname: 'Latecomer' })).status, 409, `${mode}: departed seat not reopened`);

      // Departed s0 cannot reissue s1, disconnect s1, or call any seat-authenticated endpoint.
      roomOps.length = 0;
      assert.equal((await call('POST', `tables/${tableId}/seats/s1/reissue`, { token: s0.token })).status, 403, `${mode}: reissue`);
      assert.equal(roomOps.some((o) => o.op === 'disconnect'), false, `${mode}: s1 must not be disconnected`);
      assert.equal(catalog.seatFor(tableId, s1.token), 's1', `${mode}: s1 token must not be rotated`);

      assert.equal((await call('POST', `tables/${tableId}/reclaim-token`, { token: s0.token })).status, 403, `${mode}: reclaim-token`);
      assert.equal((await call('POST', `tables/${tableId}/reclaim`, { token: minted.reclaimToken })).status, 403, `${mode}: reclaim by token`);
      assert.equal((await call('POST', `tables/${tableId}/reclaim`, { code: minted.code })).status, 403, `${mode}: reclaim by code`);
      assert.equal((await call('POST', `tables/${tableId}/reports`, { token: s0.token, category: 'other', note: 'probe' })).status, 403, `${mode}: reports`);
      assert.equal((await call('POST', `tables/${tableId}/ballot`, { key: 'k', votes: [{ token: s0.token, choice: 0 }] })).status, 403, `${mode}: ballot`);
      assert.equal((await call('POST', `tables/${tableId}/leave`, { token: s0.token })).status, 403, `${mode}: leave again`);
      assert.equal((await call('POST', `tables/${tableId}/expel`, { token: s0.token, seat: 's1' })).status, 403, `${mode}: expel`);
      assert.equal((await call('POST', `tables/${tableId}/abandon`, { token: s0.token })).status, 403, `${mode}: abandon again`);

      // Even after the match ends, departed s0 cannot rate or start a rematch; active s1 still can.
      catalog.recordMoves(tableId, 4, ['s1'], Date.now());
      assert.equal((await call('POST', `tables/${tableId}/feedback`, { token: s0.token, rating: 1 })).status, 403, `${mode}: feedback`);
      assert.equal((await call('POST', `tables/${tableId}/rematch`, { token: s0.token })).status, 403, `${mode}: rematch`);
      assert.equal((await call('POST', `tables/${tableId}/feedback`, { token: s1.token, rating: 5 })).status, 201, `${mode}: active s1 feedback`);
      assert.equal((await call('POST', `tables/${tableId}/rematch`, { token: s1.token })).status, 200, `${mode}: active s1 rematch`);
    }

    // The room taking a seat over has the same effect as the player leaving through the API.
    const created2 = await (await call('POST', 'tables', { linkToken: 'link-rev', seats: 2, bots: [] })).json() as { tableId: string };
    const tableId2 = created2.tableId;
    const h0 = await (await call('POST', `tables/${tableId2}/join`, { nickname: 'Host' })).json() as { seat: string; token: string };
    const g1 = await (await call('POST', `tables/${tableId2}/join`, { nickname: 'Guest' })).json() as { seat: string; token: string };
    const preMint = await (await call('POST', `tables/${tableId2}/reclaim-token`, { token: h0.token })).json() as { reclaimToken: string; code: string };
    catalog.seatsToBots(tableId2, ['s0']);
    assert.equal((await call('POST', `tables/${tableId2}/seats/s1/reissue`, { token: h0.token })).status, 403);
    assert.equal((await call('POST', `tables/${tableId2}/reclaim`, { token: preMint.reclaimToken })).status, 403);
    assert.equal((await call('POST', `tables/${tableId2}/reclaim`, { code: preMint.code })).status, 403);
    assert.equal(catalog.seatFor(tableId2, g1.token), 's1');
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
test('POST /tables validates and persists botDifficulty, exposes it on GET /tables/:id, and copies it on rematch', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bgc-diff-'));
  const db = nodeDb(join(dir, 'catalog.sqlite'));
  const roomCalls: { tableId: string; op: string; body: any }[] = [];
  try {
    const catalog = catalogOn(db);
    catalog.addVersion({ version_id: 'g@1.0.0+d', game_id: 'g', semver: '1.0.0', name: 'G', digest: 'd', ui: null, min_seats: 2, max_seats: 4, ai: null, bot_difficulty: 1 }, 'link-diff');
    catalog.addVersion({ version_id: 'p@1.0.0+d', game_id: 'p', semver: '1.0.0', name: 'P', digest: 'd', ui: null, min_seats: 2, max_seats: 4, ai: null }, 'link-plain');
    const ctx: ApiCtx = {
      catalog,
      bucket: { put: async () => {} },
      room: async (tableId, op, body) => {
        roomCalls.push({ tableId, op, body });
        return { status: 200, body: { ok: true } };
      },
      admit: async () => ({ problems: [], moves: 0, matches: 0 }),
      shellUrl: 'http://localhost',
      sandboxUrl: 'http://sandbox',
      budget: { maxRooms: 10, maxBundleBytes: 1_000_000 },
      analyticsStaleMs: 60_000,
    };
    const call = (method: string, path: string, body?: unknown) =>
      handleApi(new Request(`http://localhost/api/v1/${path}`, { method, body: body === undefined ? undefined : JSON.stringify(body) }), ctx);

    for (const bad of ['impossible', '', 42, null]) {
      const res = await call('POST', 'tables', { linkToken: 'link-diff', seats: 2, bots: [1], botDifficulty: bad });
      assert.equal(res.status, 400, `expected 400 for botDifficulty=${JSON.stringify(bad)}`);
    }

    const defRes = await call('POST', 'tables', { linkToken: 'link-diff', seats: 2, bots: [1] });
    assert.equal(defRes.status, 200);
    const defBody = await defRes.json() as { tableId: string; botDifficulty: string };
    assert.equal(defBody.botDifficulty, 'normal');
    const defInfo = await (await call('GET', `tables/${defBody.tableId}`)).json() as { botDifficulty: string };
    assert.equal(defInfo.botDifficulty, 'normal');

    // A game whose bots play one way offers no choice, and keeps none.
    assert.equal((await (await call('GET', 'links/link-diff')).json()).botDifficulty, true);
    assert.equal((await (await call('GET', 'links/link-plain')).json()).botDifficulty, false);
    assert.equal((await (await call('POST', 'tables', { linkToken: 'link-plain', seats: 2, bots: [1], botDifficulty: 'hard' })).json()).botDifficulty, 'normal');

    const hardRes = await call('POST', 'tables', { linkToken: 'link-diff', seats: 2, bots: [1], botDifficulty: 'hard' });
    assert.equal(hardRes.status, 200);
    const hardBody = await hardRes.json() as { tableId: string; botDifficulty: string };
    assert.equal(hardBody.botDifficulty, 'hard');
    const initCall = roomCalls.find((c) => c.tableId === hardBody.tableId && c.op === 'init');
    assert.equal(initCall?.body.botDifficulty, 'hard');

    const hardInfo = await (await call('GET', `tables/${hardBody.tableId}`)).json() as { botDifficulty: string };
    assert.equal(hardInfo.botDifficulty, 'hard');

    const joined = await (await call('POST', `tables/${hardBody.tableId}/join`, { nickname: 'Maya' })).json() as { token: string };
    catalog.recordMoves(hardBody.tableId, 6, ['s0'], Date.now());
    const rematchRes = await call('POST', `tables/${hardBody.tableId}/rematch`, { token: joined.token });
    assert.equal(rematchRes.status, 200);
    const rematchBody = await rematchRes.json() as { tableId: string };
    const rematchInfo = await (await call('GET', `tables/${rematchBody.tableId}`)).json() as { botDifficulty: string };
    assert.equal(rematchInfo.botDifficulty, 'hard');
    const rematchInit = roomCalls.find((c) => c.tableId === rematchBody.tableId && c.op === 'init');
    assert.equal(rematchInit?.body.botDifficulty, 'hard');
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('POST /waitlist deduplicates normalised emails, migrates legacy duplicates, and enforces write rate limit and row cap', async () => {
  // 1. Legacy database migration deduplicates mixed-case rows and enforces UNIQUE(contact, tier).
  {
    const dir = mkdtempSync(join(tmpdir(), 'bgc-wl-mig-'));
    const db = nodeDb(join(dir, 'catalog.sqlite'));
    try {
      db.exec('CREATE TABLE waitlist (id INTEGER PRIMARY KEY AUTOINCREMENT, contact TEXT NOT NULL, tier TEXT NOT NULL, created INTEGER NOT NULL);');
      db.run('INSERT INTO waitlist (contact, tier, created) VALUES (?, ?, ?)', 'Probe@Example.com', 'creator_pro', 100);
      db.run('INSERT INTO waitlist (contact, tier, created) VALUES (?, ?, ?)', 'probe@example.com', 'creator_pro', 200);
      db.run('INSERT INTO waitlist (contact, tier, created) VALUES (?, ?, ?)', '  PROBE@EXAMPLE.COM  ', 'creator_pro', 300);
      db.run('INSERT INTO waitlist (contact, tier, created) VALUES (?, ?, ?)', 'Probe@Example.com', 'host_pass', 400);

      const catalog = catalogOn(db);
      // Re-running catalogOn is idempotent.
      catalogOn(db);

      assert.equal(catalog.waitlistCount(), 2);
      assert.deepEqual(
        catalog.waitlistEntries().map((e) => ({ contact: e.contact, tier: e.tier, created: e.created })),
        [
          { contact: 'probe@example.com', tier: 'host_pass', created: 400 },
          { contact: 'probe@example.com', tier: 'creator_pro', created: 100 },
        ],
      );
    } finally {
      db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  }

  // 2. Duplicate submissions (including mixed-case) insert only once; distinct-email bursts hit 429 rate limit.
  {
    const dir = mkdtempSync(join(tmpdir(), 'bgc-wl-rate-'));
    const db = nodeDb(join(dir, 'catalog.sqlite'));
    try {
      const catalog = catalogOn(db);
      const ctx = makeCtx(catalog);
      const postWaitlist = (contact: string, tier: string) =>
        handleApi(
          new Request('https://shell.example/api/v1/waitlist', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ contact, tier }),
          }),
          ctx,
        );

      // 20 repeated submissions for the same email (mixed case and whitespace) insert only 1 row.
      const first = await postWaitlist('Probe@Example.com', 'creator_pro');
      assert.equal(first.status, 201);
      assert.deepEqual(await first.json(), { ok: true, tier: 'creator_pro' });

      for (let i = 0; i < 19; i++) {
        const variant = i % 2 === 0 ? 'probe@example.com' : '  PROBE@Example.COM ';
        const dup = await postWaitlist(variant, 'creator_pro');
        assert.equal(dup.status, 201, 'the answer does not say the address was already there');
        assert.deepEqual(await dup.json(), { ok: true, tier: 'creator_pro' });
      }
      assert.equal(catalog.waitlistCount(), 1);

      // Same email for a different tier is allowed and creates 1 more row.
      const otherTier = await postWaitlist('PROBE@example.com', 'host_pass');
      assert.equal(otherTier.status, 201);
      assert.deepEqual(await otherTier.json(), { ok: true, tier: 'host_pass' });
      assert.equal(catalog.waitlistCount(), 2);

      // Fill remaining 8 slots in the 10-entry sliding window; subsequent distinct emails return 429 without growing the table.
      for (let i = 0; i < 8; i++) {
        const res = await postWaitlist(`user${i}@example.com`, 'creator_pro');
        assert.equal(res.status, 201);
      }
      assert.equal(catalog.waitlistCount(), 10);

      for (let i = 8; i < 15; i++) {
        const blocked = await postWaitlist(`user${i}@example.com`, 'creator_pro');
        assert.equal(blocked.status, 429);
      }
      assert.equal(catalog.waitlistCount(), 10);

      // An address already on the list is answered like any other while the limit holds.
      const existingDuringLimit = await postWaitlist('Probe@Example.com', 'creator_pro');
      assert.equal(existingDuringLimit.status, 429);
      assert.equal(catalog.waitlistCount(), 10);
    } finally {
      db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  }

  // 3. Total row cap (10,000 rows outside the rate-limit window) rejects new distinct emails with 503.
  {
    const dir = mkdtempSync(join(tmpdir(), 'bgc-wl-cap-'));
    const db = nodeDb(join(dir, 'catalog.sqlite'));
    try {
      const catalog = catalogOn(db);
      const oldTs = Date.now() - 60 * 60_000;
      db.transaction(() => {
        for (let i = 0; i < 10_000; i++) {
          db.run('INSERT INTO waitlist (contact, tier, created) VALUES (?, ?, ?)', `seed${i}@example.com`, 'creator_pro', oldTs);
        }
      });
      assert.equal(catalog.waitlistCount(), 10_000);

      const ctx = makeCtx(catalog);
      const postWaitlist = (contact: string, tier: string) =>
        handleApi(
          new Request('https://shell.example/api/v1/waitlist', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ contact, tier }),
          }),
          ctx,
        );

      const overCap = await postWaitlist('overflow@example.com', 'creator_pro');
      assert.equal(overCap.status, 503);
      assert.equal(catalog.waitlistCount(), 10_000);

      const existingAtCap = await postWaitlist('SEED0@EXAMPLE.COM', 'creator_pro');
      assert.equal(existingAtCap.status, 503);
      assert.equal(catalog.waitlistCount(), 10_000);
    } finally {
      db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

test('GET /api/v1/tables/:id returns winners, scores, moves, endedAt, and durationMs once ended', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bgc-table-stats-'));
  const db = nodeDb(join(dir, 'catalog.sqlite'));
  try {
    const catalog = catalogOn(db);
    catalog.addVersion({ version_id: 'hearts@1.0.0+d', game_id: 'hearts', semver: '1.0.0', name: 'Hearts', digest: 'd', ui: null, min_seats: 4, max_seats: 4, ai: null }, 'link-hearts');
    const ctx = makeCtx(catalog);
    ctx.budget.maxRooms = 5;
    const call = (method: string, path: string, body?: unknown) =>
      handleApi(new Request(`https://shell.example/api/v1/${path}`, {
        method,
        headers: body === undefined ? {} : { 'content-type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      }), ctx);

    const created = await (await call('POST', 'tables', { linkToken: 'link-hearts', seats: 4, bots: [1, 2, 3] })).json() as { tableId: string };
    const before = await (await call('GET', `tables/${created.tableId}`)).json() as Record<string, unknown>;
    assert.equal(before.ended, false);
    assert.equal('winners' in before, false);
    assert.equal('scores' in before, false);
    assert.equal('moves' in before, false);
    assert.equal('endedAt' in before, false);
    assert.equal('durationMs' in before, false);

    const row = catalog.table(created.tableId)!;
    const endedAt = row.created + 684_000;
    const scores = { s0: 28, s1: 54, s2: 67, s3: 104 };
    catalog.recordMoves(created.tableId, 42, ['s0'], endedAt, scores);

    const after = await (await call('GET', `tables/${created.tableId}`)).json() as Record<string, unknown>;
    assert.equal(after.ended, true);
    assert.deepEqual(after.winners, ['s0']);
    assert.deepEqual(after.scores, scores);
    assert.equal(after.moves, 42);
    assert.equal(after.endedAt, endedAt);
    assert.equal(after.durationMs, 684_000);

    // Games that omit Outcome.scores return scores: null while still returning winners, moves, endedAt, durationMs.
    const noScoresTable = await (await call('POST', 'tables', { linkToken: 'link-hearts', seats: 4, bots: [1, 2, 3] })).json() as { tableId: string };
    const noScoresRow = catalog.table(noScoresTable.tableId)!;
    const endedAt2 = noScoresRow.created + 12_500;
    catalog.recordMoves(noScoresTable.tableId, 9, ['s1'], endedAt2);
    const afterNoScores = await (await call('GET', `tables/${noScoresTable.tableId}`)).json() as Record<string, unknown>;
    assert.equal(afterNoScores.ended, true);
    assert.deepEqual(afterNoScores.winners, ['s1']);
    assert.equal(afterNoScores.scores, null);
    assert.equal(afterNoScores.moves, 9);
    assert.equal(afterNoScores.endedAt, endedAt2);
    assert.equal(afterNoScores.durationMs, 12_500);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a seat the room will not confirm is given back, and tables from before lobbies count as started', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bgc-lobby-'));
  const db = nodeDb(join(dir, 'catalog.sqlite'));
  try {
    const catalog = catalogOn(db);
    catalog.addVersion({ version_id: 'g@1.0.0+d', game_id: 'g', semver: '1.0.0', name: 'G', digest: 'd', ui: null, min_seats: 2, max_seats: 3, ai: null }, 'link1');
    let refuse = true;
    const ctx: ApiCtx = {
      ...makeCtx(catalog),
      room: async (_id, op) => op === 'seatname' && refuse ? { status: 422, body: { error: 'It could not start.' } } : { status: 200, body: {} },
    };
    const call = async (method: string, path: string, body?: unknown) => {
      const r = await handleApi(new Request(`https://shell.example/api/v1/${path}`, { method, body: body === undefined ? undefined : JSON.stringify(body) }), ctx);
      return { status: r.status, body: (await r.json()) as any };
    };
    const { tableId } = (await call('POST', 'tables', { linkToken: 'link1', seats: 2, bots: [] })).body;
    assert.deepEqual((await call('POST', `tables/${tableId}/join`, { nickname: 'Ann' })).body.error, 'It could not start.');
    assert.equal(catalog.seatsAt(tableId).length, 0);
    refuse = false;
    assert.equal((await call('POST', `tables/${tableId}/join`, { nickname: 'Ann' })).body.seat, 's0');
    assert.equal((await call('GET', `tables/${tableId}`)).body.phase, 'waiting');

    db.exec('ALTER TABLE tables DROP COLUMN started;');
    catalogOn(db);
    assert.equal((await call('GET', `tables/${tableId}`)).body.phase, 'live');
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a room that cannot be reached leaves no half-made table, seat or rematch behind', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bgc-unreachable-'));
  const db = nodeDb(join(dir, 'catalog.sqlite'));
  try {
    const catalog = catalogOn(db);
    catalog.addVersion({ version_id: 'g@1.0.0+d', game_id: 'g', semver: '1.0.0', name: 'G', digest: 'd', ui: null, min_seats: 2, max_seats: 2, ai: null }, 'link1');
    let down = '';
    let inits = 0;
    const rooms = new Set<string>();
    const ctx: ApiCtx = {
      ...makeCtx(catalog),
      budget: { maxRooms: 10, maxBundleBytes: 100 },
      room: async (id, op) => {
        if (op === down) throw new Error('Network connection lost.');
        if (op === 'init') {
          rooms.add(id);
          inits++;
        }
        return rooms.has(id) ? { status: 200, body: { bots: [] } } : { status: 404, body: { error: 'No such table.' } };
      },
    };
    const call = async (path: string, body: unknown) => {
      const r = await handleApi(new Request(`https://shell.example/api/v1/${path}`, { method: 'POST', body: JSON.stringify(body) }), ctx);
      return { status: r.status, body: (await r.json()) as any };
    };
    const newTable = { linkToken: 'link1', seats: 2, bots: [] };

    down = 'init';
    assert.equal((await call('tables', newTable)).status, 503);
    assert.equal(catalog.tableCount(), 0);
    down = '';
    const { tableId } = (await call('tables', newTable)).body;

    down = 'seatname';
    assert.equal((await call(`tables/${tableId}/join`, { nickname: 'Ann' })).status, 503);
    assert.equal(catalog.seatsAt(tableId).length, 0);
    down = '';
    const { token, seat } = (await call(`tables/${tableId}/join`, { nickname: 'Ann' })).body;
    assert.equal(seat, 's0');

    // A recovery link made for a seat that is then given back must not open the seat for whoever takes it next.
    catalog.addSeat({ token: 'bo', table_id: tableId, seat: 's1', nickname: 'Bo', link_token: 'link1' });
    catalog.addReclaimToken({ token_hash: 'th', code_hash: 'ch', table_id: tableId, seat: 's1', expires: Date.now() + 60_000 });
    catalog.dropSeat(tableId, 's1');
    assert.equal(db.one<{ n: number }>('SELECT COUNT(*) AS n FROM reclaim_tokens')!.n, 0);

    catalog.recordMoves(tableId, 5, ['s0'], Date.now());
    down = 'init';
    assert.equal((await call(`tables/${tableId}/rematch`, { token })).status, 503);
    assert.equal(catalog.table(tableId)!.rematch_table_id, null);
    down = 'rematch'; // the rematch stands even if the old table can't announce it
    const next = await call(`tables/${tableId}/rematch`, { token });
    assert.equal(next.status, 200);
    down = '';
    rooms.delete(next.body.tableId); // as if the host stopped before the room started
    inits = 0;
    const repaired = await Promise.all([1, 2].map(() => call(`tables/${tableId}/rematch`, { token })));
    assert.deepEqual(repaired.map((r) => r.body.tableId), [next.body.tableId, next.body.tableId]);
    assert.ok(rooms.has(next.body.tableId));
    assert.equal(inits, 1, 'two requests share one repair');
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a reusable seed is scoped to the server key and default deals are unique', async () => {
  const { hashSeed } = await import('../src/api.ts');
  const key = new Uint8Array(32).fill(1);
  assert.equal(hashSeed('daily', key), hashSeed('daily', key.slice()));
  assert.notEqual(hashSeed('daily', key), hashSeed('daily', new Uint8Array(32)));
  assert.notEqual(hashSeed('daily'), hashSeed('daily'));
});
