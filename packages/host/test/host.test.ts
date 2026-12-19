// The hosted host's two Workers under Miniflare, as wrangler would run them: publish through the Catalog Durable
// Object, a table on a MatchRoom reached straight from the API Worker's WebSocket route, and frames with CORS from the
// frame Worker. The sandbox binding is a Node function here; the hosted sandbox is spike S-1.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join, resolve } from 'node:path';
import { build } from 'esbuild';
import { Miniflare, Response as MfResponse } from 'miniflare';
import { createSandboxPool } from '@boardgamecommons/sandbox';
import { bundleGame } from '../../cli/src/bundle.ts';

const root = resolve(import.meta.dirname, '../../..');
const worker = async (entry: string) =>
  (await build({ entryPoints: [join(import.meta.dirname, '../src', entry)], bundle: true, write: false, format: 'esm', platform: 'browser', target: 'es2022', external: ['cloudflare:workers', 'node:*'], logLevel: 'silent' })).outputFiles[0].text;

test('the hosted host publishes, seats and plays a table, and serves frames with CORS', async () => {
  const pool = createSandboxPool({ size: 2 });
  let bucket: any;
  const SHELL_URL = 'https://play.test';
  const FRAMES_URL = 'https://frames.test';
  const mf = new Miniflare({
    host: '127.0.0.1',
    port: 0,
    workers: [
      {
        name: 'bgc-host-api',
        modules: true,
        script: await worker('api.ts'),
        compatibilityDate: '2026-07-01',
        compatibilityFlags: ['nodejs_compat'],
        durableObjects: { CATALOG: { className: 'Catalog', useSQLite: true }, ROOMS: { className: 'MatchRoom', useSQLite: true } },
        r2Buckets: ['BUNDLES'],
        bindings: { SHELL_URL, FRAMES_URL, ADMIN_SECRET: 'admin-secret' },
        serviceBindings: {
          TELEMETRY: 'bgc-host-api',
          ASSETS: async () => new MfResponse('shell'),
          async SANDBOX(req: any) {
            const { version, rules, op, args, cpuMs } = await req.json();
            try {
              const code = rules ?? (await (await bucket.get(`bundle/${version}/rules.js`)).text());
              return new MfResponse(JSON.stringify({ value: await pool.run(code, op, args, { cpuMs: Math.max(cpuMs ?? 0, 1000) }) }));
            } catch (e) {
              return new MfResponse(JSON.stringify({ error: (e as Error).message }), { status: 422 });
            }
          },
        },
      },
      {
        name: 'bgc-host-frames',
        modules: true,
        script: await worker('frames.ts'),
        compatibilityDate: '2026-07-01',
        durableObjects: { CATALOG: { className: 'Catalog', scriptName: 'bgc-host-api', useSQLite: true } },
        r2Buckets: ['BUNDLES'],
        bindings: { SHELL_URL, FRAMES_URL },
        serviceBindings: { ASSETS: async () => new MfResponse('generic', { status: 200 }) },
      },
    ],
  });
  try {
    const url = await mf.ready;
    bucket = await mf.getR2Bucket('BUNDLES');
    const call = async (method: string, path: string, body?: unknown, bearer?: string) => {
      const headers: Record<string, string> = bearer ? { authorization: `Bearer ${bearer}` } : {};
      const res = await fetch(new URL(path, url), { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
      return { status: res.status, body: (await res.json()) as any };
    };

    const bundled = await bundleGame(join(root, 'checks/fixtures/hostile'));
    const files = Object.fromEntries(Object.entries(bundled.files).map(([p, b]) => [p, Buffer.from(b).toString('base64')]));
    const manifest = { ...bundled.manifest, minSeats: 2, maxSeats: 2, ui: 'ui/index.html', licence: 'MIT', assetLicences: ['CC0-1.0'], hostProtocol: 1 };
    const publish = (m: object, bearer?: string) => call('POST', '/api/v1/publish', {
      manifest: m,
      files: { ...files, 'ui/index.html': Buffer.from('<p>hi</p>').toString('base64'), 'assets/a.svg': Buffer.from('<svg/>').toString('base64') },
    }, bearer);

    // Trust (ticket 63): only the admin issues Designer tokens, and publish needs one.
    assert.equal((await call('POST', '/api/v1/designers', { name: 'Ada' })).status, 403);
    assert.equal((await call('POST', '/api/v1/designers', { name: 'Ada' }, 'wrong')).status, 403);
    const ada = (await call('POST', '/api/v1/designers', { name: 'Ada' }, 'admin-secret')).body;
    const bea = (await call('POST', '/api/v1/designers', { name: 'Bea' }, 'admin-secret')).body;
    assert.match(ada.token, /^[0-9a-f]{64}$/);
    assert.equal((await publish(manifest)).status, 401, 'no token, no publish');
    assert.equal((await publish(manifest, 'not-a-token')).status, 403);
    // Licences inside ADR 0006 (c), and a Host protocol this host speaks (tickets 59, 64).
    assert.equal((await publish({ ...manifest, licence: 'GPL-3.0-only' }, ada.token)).status, 400);
    assert.equal((await publish({ ...manifest, assetLicences: ['LicenseRef-proprietary'] }, ada.token)).status, 400);
    assert.equal((await publish({ ...manifest, hostProtocol: 2 }, ada.token)).status, 400);

    const pub = await publish(manifest, ada.token);
    assert.equal(pub.status, 200, JSON.stringify(pub.body));
    assert.equal(pub.body.link, `${SHELL_URL}/g/${pub.body.linkToken}`);

    const { body: table } = await call('POST', '/api/v1/tables', { linkToken: pub.body.linkToken, seats: 2 });
    const seat = await call('POST', `/api/v1/tables/${table.tableId}/join`, { nickname: 'a' });
    assert.equal(seat.body.seat, 's0');

    const ws = new WebSocket(`${String(url).replace('http', 'ws')}api/v1/tables/${table.tableId}/ws?token=${seat.body.token}`);
    const inbox: any[] = [];
    const waiting: ((m: any) => void)[] = [];
    ws.addEventListener('message', (e) => (waiting.length ? waiting.shift()!(JSON.parse(String(e.data))) : inbox.push(JSON.parse(String(e.data)))));
    const next = () => new Promise<any>((done) => (inbox.length ? done(inbox.shift()) : waiting.push(done)));
    assert.equal((await next()).frame.seq, 0);

    // Tokenless spectator socket receives public frames live, allows sync, and rejects move/undo.
    const specWs = new WebSocket(`${String(url).replace('http', 'ws')}api/v1/tables/${table.tableId}/ws`);
    const specInbox: any[] = [];
    const specWaiting: ((m: any) => void)[] = [];
    let specCloseCode = 0;
    const specClosed = new Promise<void>((done) => specWs.addEventListener('close', (e) => { specCloseCode = e.code; done(); }));
    specWs.addEventListener('message', (e) => (specWaiting.length ? specWaiting.shift()!(JSON.parse(String(e.data))) : specInbox.push(JSON.parse(String(e.data)))));
    const specNext = () => new Promise<any>((done) => (specInbox.length ? done(specInbox.shift()) : specWaiting.push(done)));
    const specInitial = await specNext();
    assert.equal(specInitial.frame.seq, 0);
    assert.equal(specInitial.frame.seat, null);
    assert.deepEqual(specInitial.frame.legalMoves, []);

    ws.send(JSON.stringify({ t: 'move', move: { kind: 'ok' }, clientMoveId: 'm1' }));
    assert.equal((await next()).frame.seq, 1);
    const specMoved = await specNext();
    assert.equal(specMoved.frame.seq, 1);
    assert.equal(specMoved.frame.seat, null);

    specWs.send(JSON.stringify({ t: 'move', move: { kind: 'ok' }, clientMoveId: 'spec-m1' }));
    const specMoveErr = await specNext();
    assert.equal(specMoveErr.t, 'error');
    assert.equal(specMoveErr.clientMoveId, 'spec-m1');
    specWs.send(JSON.stringify({ t: 'undo' }));
    assert.equal((await specNext()).t, 'error');
    specWs.send(JSON.stringify({ t: 'sync' }));
    const specSynced = await specNext();
    assert.equal(specSynced.frame.seq, 1, 'spectator move/undo left match state unchanged');
    assert.equal(specSynced.frame.seat, null);

    const unknownWs = await mf.dispatchFetch(new URL('/api/v1/tables/00000000000000000000000000000000/ws', url), { headers: { upgrade: 'websocket' } });
    assert.equal(unknownWs.status, 404, 'tokenless WS upgrade for unknown table returns 404');

    // Operations (ticket 72): the admin's monthly table limit refuses new tables, and status reports it.
    assert.equal((await call('POST', '/api/v1/limits', { monthlyTables: 1 })).status, 403);
    assert.equal((await call('POST', '/api/v1/limits', { monthlyTables: 1 }, 'admin-secret')).status, 200);
    const capped = await call('POST', '/api/v1/tables', { linkToken: pub.body.linkToken, seats: 2 });
    assert.equal(capped.status, 429, JSON.stringify(capped.body));
    const status = (await call('GET', '/api/v1/status', undefined, 'admin-secret')).body;
    assert.deepEqual(status.protocols, { spoken: [1], live: [1], missing: [] }, 'the host speaks every protocol its live bundles declare');
    assert.deepEqual(status.monthlyTables, { limit: 1, started: 1 });
    const refused = await mf.dispatchFetch(new URL(`/api/v1/tables/${table.tableId}/ws?token=nope`, url), { headers: { upgrade: 'websocket' } });
    assert.equal(refused.status, 403, 'a token that holds no seat is refused');

    assert.equal((await publish({ ...manifest, version: '1.0.1' }, bea.token)).status, 403, 'the game id is bound to its first publisher');
    const v2 = await publish({ ...manifest, version: '1.0.1' }, ada.token);
    assert.equal(v2.status, 200);
    const revokeV2 = (bearer?: string) => call('POST', `/api/v1/versions/${encodeURIComponent(v2.body.versionId)}/revoke`, { reason: 'test' }, bearer);
    assert.equal((await revokeV2(bea.token)).status, 403, "another Designer's revoke is refused");
    assert.equal((await revokeV2()).status, 401);
    assert.equal((await revokeV2(ada.token)).status, 200);
    // A withdrawn token publishes nothing more.
    assert.equal((await call('POST', `/api/v1/designers/${bea.designerId}/withdraw`, {}, 'admin-secret')).status, 200);
    assert.equal((await publish({ ...manifest, id: 'bea-game' }, bea.token)).status, 403);

    const frames = (await mf.getWorker('bgc-host-frames')) as unknown as { fetch(url: string): Promise<Response> };
    const base = `${FRAMES_URL}/bundle/${encodeURIComponent(pub.body.versionId)}`;
    const page = await frames.fetch(`${base}/ui/index.html`);
    assert.equal(page.status, 200);
    assert.equal(await page.text(), '<p>hi</p>');
    assert.equal(page.headers.get('access-control-allow-origin'), '*');
    assert.ok(page.headers.get('content-security-policy')!.includes(`frame-ancestors ${SHELL_URL}`));
    assert.equal((await frames.fetch(`${base}/assets/a.svg`)).headers.get('content-type'), 'image/svg+xml');
    assert.equal((await frames.fetch(`${base}/rules.js`)).status, 404, 'rules are not served to browsers');

    // R-5: a revoke reaches a live table's socket (and spectators) in under 10 s.
    const started = Date.now();
    const revoke = await call('POST', `/api/v1/versions/${encodeURIComponent(pub.body.versionId)}/revoke`, { reason: 'test' }, 'admin-secret');
    assert.equal(revoke.status, 200, 'the admin can revoke any version');
    assert.equal((await next()).t, 'revoked');
    assert.equal((await specNext()).t, 'revoked');
    await specClosed;
    assert.equal(specCloseCode, 4410, 'revoked spectator socket closes with 4410');
    const revokedSpec = await mf.dispatchFetch(new URL(`/api/v1/tables/${table.tableId}/ws`, url), { headers: { upgrade: 'websocket' } });
    assert.equal(revokedSpec.status, 410, 'tokenless WS upgrade for revoked version returns 410');
    assert.ok(Date.now() - started < 10_000, `the revoke took ${Date.now() - started} ms to reach the table`);
    // Ticket 66: a revoked version's replay is admin-only (this match is unfinished, so the room itself answers 409).
    assert.equal((await call('GET', `/api/v1/tables/${table.tableId}/replay`)).status, 410);
    assert.equal((await call('GET', `/api/v1/tables/${table.tableId}/replay`, undefined, 'admin-secret')).status, 409);
    assert.equal((await frames.fetch(`${base}/ui/index.html`)).status, 410, 'a revoked version is gone from the frame Worker too');
  } finally {
    await mf.dispose();
    await pool.close();
  }
});
