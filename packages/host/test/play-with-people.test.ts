// "Play with people" (boardgamecommons#117) on the hosted host's own Workers: one Catalog Durable Object seats everyone, while each
// table's room is another object, so a burst of arrivals crosses between them.
import assert from 'node:assert/strict';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { Miniflare, Response as MfResponse } from 'miniflare';
import { bundleGame } from '../../cli/src/bundle.ts';
import { workerModules } from './worker.ts';

const root = resolve(import.meta.dirname, '../../..');

test('50 people who arrive at once share the fewest tables on the hosted host, and a seat given up is open again', async () => {
  const mf = new Miniflare({
    name: 'bgc-host-api',
    ...(await workerModules('src/api.ts')),
    compatibilityDate: '2026-07-01',
    compatibilityFlags: ['nodejs_compat'],
    durableObjects: { CATALOG: { className: 'Catalog', useSQLite: true }, ROOMS: { className: 'MatchRoom', useSQLite: true } },
    r2Buckets: ['BUNDLES'],
    bindings: { SHELL_URL: 'https://play.test', FRAMES_URL: 'https://frames.test', ADMIN_SECRET: 'admin-secret' },
    serviceBindings: { TELEMETRY: { name: 'bgc-host-api', entrypoint: 'TelemetryEntrypoint' }, ASSETS: async () => new MfResponse('shell') },
  });
  try {
    const call = async (path: string, body?: unknown, bearer?: string) => {
      const res = await mf.dispatchFetch(`https://play.test/api/v1/${path}`, { method: body === undefined ? 'GET' : 'POST', headers: { 'cf-connecting-ip': '192.0.2.1', ...(bearer ? { authorization: `Bearer ${bearer}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
      return { status: res.status, body: (await res.json()) as any };
    };
    const { body: ada } = await call('designers', { name: 'Ada' }, 'admin-secret');
    const bundled = await bundleGame(join(root, 'checks/fixtures/hostile'));
    const pub = await call('publish', {
      manifest: { ...bundled.manifest, minSeats: 3, maxSeats: 3, licence: 'MIT', assetLicences: ['CC0-1.0'], hostProtocol: 1 },
      files: Object.fromEntries(Object.entries(bundled.files).map(([p, b]) => [p, Buffer.from(b).toString('base64')])),
    }, ada.token);
    assert.equal(pub.status, 200, JSON.stringify(pub.body));
    const play = (i: number) => call(`links/${pub.body.linkToken}/play`, { nickname: `P${i}`, testerId: `tester-${i}`, pace: 'live' });
    assert.equal((await play(0)).body.code, 'PUBLIC_LISTING_NOT_ALLOWED', 'only a game the host has cleared');
    assert.equal((await call(`games/${bundled.manifest.id}/listing`, { listed: true }, 'admin-secret')).status, 200);

    const all = await Promise.all(Array.from({ length: 50 }, (_, i) => play(i)));
    assert.deepEqual(all.filter((r) => r.status !== 200).map((r) => r.body), []);
    const ids = [...new Set(all.map((r) => r.body.tableId as string))];
    assert.equal(ids.length, 17);
    assert.equal(new Set(all.map((r) => `${r.body.tableId} ${r.body.seat}`)).size, 50);
    const tables = await Promise.all(ids.map(async (id) => (await call(`tables/${id}`)).body));
    assert.equal(tables.filter((t) => t.phase === 'live').length, 16);

    const waiting = tables.find((t) => t.phase === 'waiting');
    const one = all.find((r) => r.body.tableId === waiting.tableId)!.body;
    assert.equal((await call(`tables/${waiting.tableId}/leave`, { token: one.token })).body.released, true);
    assert.equal((await call(`tables/${waiting.tableId}`)).body.seats.filter((s: any) => s.nickname === null && !s.bot).length, 2, 'the room told the Catalog');
  } finally {
    await mf.dispose();
  }
});
