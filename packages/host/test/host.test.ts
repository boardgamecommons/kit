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
        bindings: { SHELL_URL, FRAMES_URL },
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
    const call = async (method: string, path: string, body?: unknown) => {
      const res = await fetch(new URL(path, url), { method, body: body === undefined ? undefined : JSON.stringify(body) });
      return { status: res.status, body: (await res.json()) as any };
    };

    const bundled = await bundleGame(join(root, 'checks/fixtures/hostile'));
    const files = Object.fromEntries(Object.entries(bundled.files).map(([p, b]) => [p, Buffer.from(b).toString('base64')]));
    const pub = await call('POST', '/api/v1/publish', {
      manifest: { ...bundled.manifest, minSeats: 2, maxSeats: 2, ui: 'ui/index.html' },
      files: { ...files, 'ui/index.html': Buffer.from('<p>hi</p>').toString('base64'), 'assets/a.svg': Buffer.from('<svg/>').toString('base64') },
    });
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
    ws.send(JSON.stringify({ t: 'move', move: { kind: 'ok' }, clientMoveId: 'm1' }));
    assert.equal((await next()).frame.seq, 1);
    ws.close();
    const refused = await mf.dispatchFetch(new URL(`/api/v1/tables/${table.tableId}/ws?token=nope`, url), { headers: { upgrade: 'websocket' } });
    assert.equal(refused.status, 403, 'a token that holds no seat is refused');

    const frames = (await mf.getWorker('bgc-host-frames')) as unknown as { fetch(url: string): Promise<Response> };
    const base = `${FRAMES_URL}/bundle/${encodeURIComponent(pub.body.versionId)}`;
    const page = await frames.fetch(`${base}/ui/index.html`);
    assert.equal(page.status, 200);
    assert.equal(await page.text(), '<p>hi</p>');
    assert.equal(page.headers.get('access-control-allow-origin'), '*');
    assert.ok(page.headers.get('content-security-policy')!.includes(`frame-ancestors ${SHELL_URL}`));
    assert.equal((await frames.fetch(`${base}/assets/a.svg`)).headers.get('content-type'), 'image/svg+xml');
    assert.equal((await frames.fetch(`${base}/rules.js`)).status, 404, 'rules are not served to browsers');

    const revoke = await call('POST', `/api/v1/versions/${encodeURIComponent(pub.body.versionId)}/revoke`, { reason: 'test' });
    assert.equal(revoke.status, 200);
    assert.equal((await frames.fetch(`${base}/ui/index.html`)).status, 410, 'a revoked version is gone from the frame Worker too');
  } finally {
    await mf.dispose();
    await pool.close();
  }
});
