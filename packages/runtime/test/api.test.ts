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
