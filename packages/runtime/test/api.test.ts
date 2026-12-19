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
