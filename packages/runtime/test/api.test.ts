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
