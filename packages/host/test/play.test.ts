// Each Reference game published and played to its end through the API Worker, with nothing standing in for the rules.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { join, resolve } from 'node:path';
import { Miniflare, Response as MfResponse } from 'miniflare';
import { bundleGame } from '../../cli/src/bundle.ts';
import { workerModules } from './worker.ts';

const root = resolve(import.meta.dirname, '../../..');
const mf = new Miniflare({
  host: '127.0.0.1',
  port: 0,
  name: 'bgc-host-api',
  ...(await workerModules('src/api.ts')),
  compatibilityDate: '2026-07-01',
  compatibilityFlags: ['nodejs_compat'],
  durableObjects: { CATALOG: { className: 'Catalog', useSQLite: true }, ROOMS: { className: 'MatchRoom', useSQLite: true } },
  r2Buckets: ['BUNDLES'],
  bindings: { SHELL_URL: 'https://play.test', FRAMES_URL: 'https://frames.test', ADMIN_SECRET: 'admin-secret' },
  serviceBindings: { TELEMETRY: { name: 'bgc-host-api', entrypoint: 'TelemetryEntrypoint' }, ASSETS: async () => new MfResponse('shell') },
});
after(() => mf.dispose());

for (const [name, seats] of [['hearts', 4], ['hex', 2], ['terraces', 2]] as const) {
  test(`${name} passes admission and plays a match on the hosted host`, async () => {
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
