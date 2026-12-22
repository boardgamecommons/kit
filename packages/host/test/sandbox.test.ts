// The hosted rules sandbox on local workerd: the hostile suite's isolation half, parity with the Reference host, and
// each Reference game published and played through the API Worker with no stand-in for the sandbox.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { join, resolve } from 'node:path';
import { build } from 'esbuild';
import { Miniflare, Response as MfResponse } from 'miniflare';
import { bundleGame } from '../../cli/src/bundle.ts';
import { isolation, parity, type Row, type Run } from './s1/suite.ts';

const root = resolve(import.meta.dirname, '../../..');
const worker = async (entry: string) =>
  (await build({ entryPoints: [join(import.meta.dirname, '..', entry)], bundle: true, write: false, format: 'esm', platform: 'browser', target: 'es2022', external: ['cloudflare:workers', 'node:*'], logLevel: 'silent' })).outputFiles[0].text;

const PROBE_TOKEN = 'probe';
const base = { modules: true, compatibilityDate: '2026-07-01' };
const mf: any = new Miniflare({
  host: '127.0.0.1',
  port: 0,
  workers: [
    {
      ...base,
      name: 'bgc-host-api',
      script: await worker('src/api.ts'),
      compatibilityFlags: ['nodejs_compat'],
      durableObjects: { CATALOG: { className: 'Catalog', useSQLite: true }, ROOMS: { className: 'MatchRoom', useSQLite: true } },
      r2Buckets: { BUNDLES: 'bundles' },
      bindings: { SHELL_URL: 'https://play.test', FRAMES_URL: 'https://frames.test', ADMIN_SECRET: 'admin-secret' },
      serviceBindings: {
        TELEMETRY: { name: 'bgc-host-api', entrypoint: 'TelemetryEntrypoint' },
        ASSETS: async () => new MfResponse('shell'),
        SANDBOX: 'bgc-host-sandbox',
      },
    },
    { ...base, name: 'bgc-host-sandbox', script: await worker('src/sandbox.ts'), workerLoaders: { LOADER: {} }, r2Buckets: { BUNDLES: 'bundles' } },
    { ...base, name: 'probe', script: await worker('test/s1/probe.ts'), workerLoaders: { LOADER: {} }, bindings: { PROBE_TOKEN } },
  ],
});
after(() => mf.dispose());

const probe: any = await mf.getWorker('probe');
const run: Run = async (body) => {
  const t = performance.now();
  const res = await probe.fetch('http://probe/run', { method: 'POST', headers: { authorization: `Bearer ${PROBE_TOKEN}` }, body: JSON.stringify(body) });
  return { status: res.status, body: (await res.json()) as any, ms: performance.now() - t };
};
const report = (rows: Row[]) => {
  for (const r of rows) console.log(`${r.ok ? 'pass' : 'FAIL'}  ${r.name}: ${r.detail}`);
  assert.deepEqual(rows.filter((r) => !r.ok), []);
};

test('hostile rules reach nothing outside their own isolate', async () => report(await isolation(run)));

test('1,000 random moves leave the same state as on the Reference host', async () => report(await parity(run, 1000)));

test('the probe refuses a caller without its token', async () => {
  assert.equal((await probe.fetch('http://probe/run', { method: 'POST', body: '{}' })).status, 403);
});

test('a version whose rules are gone says so', async () => {
  const sandbox: any = await mf.getWorker('bgc-host-sandbox');
  const res = await sandbox.fetch('http://sandbox/run', { method: 'POST', body: JSON.stringify({ version: 'nope@1.0.0', op: 'status', args: '{}' }) });
  assert.equal(res.status, 422);
  assert.match(((await res.json()) as any).error, /rules for nope@1\.0\.0 are missing/);
});

for (const [name, seats] of [['hearts', 4], ['hex', 2], ['terraces', 2]] as const) {
  test(`${name} passes admission and plays a match on the hosted sandbox`, async () => {
    const url = await mf.ready;
    const call = async (method: string, path: string, body?: unknown, bearer?: string) => {
      const res = await fetch(new URL(path, url), { method, headers: bearer ? { authorization: `Bearer ${bearer}` } : {}, body: body === undefined ? undefined : JSON.stringify(body) });
      return { status: res.status, body: (await res.json()) as any };
    };
    const dir = join(root, 'packages/games', name);
    const { manifest, files } = await bundleGame(dir);
    const { minSeats, maxSeats } = (await import(join(dir, 'src/index.ts'))).default;
    const designer = (await call('POST', '/api/v1/designers', { name }, 'admin-secret')).body;
    const t = performance.now();
    const pub = await call('POST', '/api/v1/publish', {
      manifest: { licence: 'MIT', assetLicences: ['CC0-1.0'], ...manifest, minSeats, maxSeats },
      files: Object.fromEntries(Object.entries(files).map(([p, b]) => [p, Buffer.from(b).toString('base64')])),
    }, designer.token);
    assert.equal(pub.status, 200, JSON.stringify(pub.body));
    console.log(`${name}: published in ${((performance.now() - t) / 1000).toFixed(1)} s`);

    // One human and bots: the human plays its first legal move each turn until the match ends.
    const { body: table } = await call('POST', '/api/v1/tables', { linkToken: pub.body.linkToken, seats, bots: Array.from({ length: seats - 1 }, (_, i) => i + 1) });
    const seat = (await call('POST', `/api/v1/tables/${table.tableId}/join`, { nickname: 'a' })).body;
    const ws = new WebSocket(`${String(url).replace('http', 'ws')}api/v1/tables/${table.tableId}/ws?token=${seat.token}`);
    let moves = 0;
    const outcome = await new Promise<any>((done, fail) => {
      let answered = -1;
      ws.addEventListener('close', () => fail(new Error('the socket closed')));
      ws.addEventListener('message', (e) => {
        const m = JSON.parse(String(e.data));
        if (m.t === 'error') return fail(new Error(m.error));
        if (m.t !== 'frame') return;
        if (m.frame.outcome) return done(m.frame.outcome);
        if (!m.frame.legalMoves.length || m.frame.seq <= answered) return;
        answered = m.frame.seq;
        ws.send(JSON.stringify({ t: 'move', move: m.frame.legalMoves[0], clientMoveId: `m${moves++}` }));
      });
    });
    ws.close();
    assert.ok(Array.isArray(outcome.winners));
    console.log(`${name}: ${moves} human moves to an outcome`);
  });
}
