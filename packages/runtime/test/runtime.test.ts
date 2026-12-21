// The runtime end to end on the hostile fixture (it imports only core, so it bundles without the games).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { bundleGame } from '../../cli/src/bundle.ts';
import { startStack } from '../src/stack.ts';

const root = resolve(import.meta.dirname, '../../..');

test('publish, tables, seats, the room, the frame origin and a restart', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'bgc-runtime-'));
  const stack = await startStack({ dataDir });
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(`${stack.apiUrl}${path}`, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, body: await res.json() as any };
  };
  try {
    const bundled = await bundleGame(join(root, 'checks/fixtures/hostile'));
    const { files } = bundled;
    const manifest = { ...bundled.manifest, minSeats: 2, maxSeats: 2 };
    const b64 = (m: object, extra: Record<string, string> = {}) => ({
      manifest: m,
      files: { ...Object.fromEntries(Object.entries(files).map(([p, b]) => [p, Buffer.from(b).toString('base64')])), ...extra },
    });
    const pub = await call('POST', '/api/v1/publish', b64({ ...manifest, ui: 'ui/index.html' }, { 'ui/index.html': Buffer.from('<p>hi</p>').toString('base64') }));
    assert.equal(pub.status, 200);
    assert.match(pub.body.versionId, /^hostile@1\.0\.0\+[0-9a-f]{64}$/);
    assert.equal(pub.body.link, `${stack.shellUrl}/g/${pub.body.linkToken}`);
    assert.equal((await call('POST', '/api/v1/publish', b64(manifest))).status, 409, 'a semver is published once');
    assert.equal((await call('POST', '/api/v1/publish', b64({ ...manifest, version: '1.0.1' }, { '../x': 'eA==' }))).status, 400, 'no path escapes');
    assert.equal((await call('GET', '/api/v1/games')).status, 404);
    assert.equal((await fetch(`${stack.shellUrl}/g/${pub.body.linkToken}`)).status, 200);
    assert.equal((await fetch(`${stack.shellUrl}/g/nope`)).status, 404);

    // The game frame comes from the other origin, under a CSP that blocks the network and pins the parent.
    const meta = await call('GET', `/api/v1/versions/${encodeURIComponent(pub.body.versionId)}`);
    const frame = await fetch(meta.body.frameUrl);
    assert.equal(frame.status, 200);
    assert.ok(meta.body.frameUrl.startsWith(stack.sandboxUrl));
    const csp = frame.headers.get('content-security-policy')!;
    assert.match(csp, /connect-src 'none'/);
    assert.ok(csp.includes(`frame-ancestors ${stack.shellUrl}`));
    assert.equal((await fetch(`${stack.sandboxUrl}/bundle/${encodeURIComponent(pub.body.versionId)}/rules.js`)).status, 404, 'rules are not served to browsers');

    const qr = await fetch(`${stack.apiUrl}/api/v1/qr?data=${encodeURIComponent(`${stack.shellUrl}/t/x`)}`);
    assert.match(await qr.text(), /^<svg/);

    // The hostile game never ends and every seat is always active, so a bot here would move forever: humans only.
    const { body: table } = await call('POST', '/api/v1/tables', { linkToken: pub.body.linkToken, seats: 2 });
    const seat = await call('POST', `/api/v1/tables/${table.tableId}/join`, { nickname: 'a' });
    assert.deepEqual(seat.body.seat, 's0');
    assert.equal((await call('POST', `/api/v1/tables/${table.tableId}/join`, { nickname: 'b' })).body.seat, 's1');
    assert.equal((await call('POST', `/api/v1/tables/${table.tableId}/join`, { nickname: 'c' })).status, 409, 'the table is full');
    assert.equal((await call('GET', `/api/v1/tables/${table.tableId}`)).body.seats[1].nickname, 'b');

    const open = (token?: string) => {
      const q = token ? `?token=${token}` : '';
      const ws = new WebSocket(`${stack.apiUrl.replace('http', 'ws')}/api/v1/tables/${table.tableId}/ws${q}`);
      const inbox: any[] = [];
      const waiting: ((m: any) => void)[] = [];
      ws.addEventListener('message', (e) => (waiting.length ? waiting.shift()!(JSON.parse(String(e.data))) : inbox.push(JSON.parse(String(e.data)))));
      const next = () => new Promise<any>((done) => (inbox.length ? done(inbox.shift()) : waiting.push(done)));
      return { ws, next };
    };
    const a = open(seat.body.token);
    assert.equal((await a.next()).frame.seq, 0);
    const spec = open();
    const specInit = await spec.next();
    assert.equal(specInit.frame.seq, 0);
    assert.equal(specInit.frame.seat, null);
    assert.deepEqual(specInit.frame.legalMoves, []);

    a.ws.send(JSON.stringify({ t: 'move', move: { kind: 'ok' }, clientMoveId: 'm1' }));
    const moved = (await a.next()).frame;
    assert.equal(moved.seq, 1);
    assert.ok(!JSON.stringify(moved).includes('seed'));
    const specMoved = (await spec.next()).frame;
    assert.equal(specMoved.seq, 1);
    assert.equal(specMoved.seat, null);

    // Spectators can sync, but move and undo are rejected without changing state.
    spec.ws.send(JSON.stringify({ t: 'move', move: { kind: 'ok' }, clientMoveId: 'sm1' }));
    const specMoveErr = await spec.next();
    assert.equal(specMoveErr.t, 'error');
    assert.equal(specMoveErr.clientMoveId, 'sm1');
    spec.ws.send(JSON.stringify({ t: 'undo' }));
    assert.equal((await spec.next()).t, 'error');
    spec.ws.send(JSON.stringify({ t: 'sync' }));
    assert.equal((await spec.next()).frame.seq, 1);
    spec.ws.close();
    a.ws.send(JSON.stringify({ t: 'move', move: { kind: 'loop' }, clientMoveId: 'm2' }));
    const refused = await a.next();
    assert.equal(refused.t, 'error');
    assert.equal(refused.clientMoveId, 'm2');
    assert.match(refused.error, /time limit/);
    a.ws.send(JSON.stringify({ t: 'move', move: { kind: 'ok' }, clientMoveId: 'm1' }));
    assert.equal((await a.next()).frame.seq, 1, 'a resent move id is applied once');
    a.ws.close();

    const replay = await call('GET', `/api/v1/tables/${table.tableId}/replay`);
    assert.equal(replay.status, 409);
    assert.ok(!JSON.stringify(replay.body).includes('seed'));
    assert.deepEqual((await call('GET', `/api/v1/tables/${table.tableId}/log`)).body.log.map((e: any) => e.clientMoveId), ['m1']);
    const upgradeStatus = (path: string) =>
      new Promise<number>((done, fail) => {
        const req = httpRequest(`${stack.apiUrl}${path}`, {
          headers: { connection: 'Upgrade', upgrade: 'websocket', 'sec-websocket-version': '13', 'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==' },
        });
        req.on('response', (res) => { res.resume(); done(res.statusCode ?? 0); });
        req.on('upgrade', (_res, sock) => { sock.destroy(); done(101); });
        req.on('error', fail);
        req.end();
      });
    const stranger = open('wrong');
    await new Promise((done) => stranger.ws.addEventListener('close', done));
    assert.equal(stranger.ws.readyState, WebSocket.CLOSED, 'a bad seat token never gets a socket');
    assert.equal(await upgradeStatus('/api/v1/tables/00000000000000000000000000000000/ws'), 404, 'a missing table refuses tokenless WS upgrade with 404');

    // Restart: same ports and storage, the room wakes from SQLite and rules reload from R2.
    const url = stack.apiUrl;
    await stack.restart();
    assert.equal(stack.apiUrl, url);
    const again = open(seat.body.token);
    assert.deepEqual((await again.next()).frame, moved);
    again.ws.close();

    // 50 testers per link; the 51st is refused, naming the cap.
    let joined = 2; // a and b above
    let refusedJoin: any;
    while (!refusedJoin) {
      const { body: t } = await call('POST', '/api/v1/tables', { linkToken: pub.body.linkToken, seats: 2 });
      for (let i = 0; i < 2 && !refusedJoin; i++) {
        const r = await call('POST', `/api/v1/tables/${t.tableId}/join`, { nickname: `t${joined}` });
        if (r.status === 200) joined++;
        else refusedJoin = r;
      }
    }
    assert.equal(joined, 50);
    assert.equal(refusedJoin.status, 403);
    assert.match(refusedJoin.body.error, /50/);

    const liveSpec = open();
    assert.equal((await liveSpec.next()).frame.seq, 1);
    let liveSpecCode = 0;
    const liveSpecClosed = new Promise<void>((done) => liveSpec.ws.addEventListener('close', (e) => { liveSpecCode = e.code; done(); }));
    assert.equal((await call('POST', `/api/v1/versions/${encodeURIComponent(pub.body.versionId)}/revoke`, { reason: 'test' })).status, 200);
    assert.equal((await liveSpec.next()).t, 'revoked');
    await liveSpecClosed;
    assert.equal(liveSpecCode, 4410, 'revoked spectator socket closes with 4410');
    assert.equal(await upgradeStatus(`/api/v1/tables/${table.tableId}/ws`), 410, 'a revoked table refuses tokenless WS upgrade with 410');
    assert.equal((await call('POST', '/api/v1/tables', { linkToken: pub.body.linkToken, seats: 2 })).status, 410);
    assert.equal((await fetch(meta.body.frameUrl)).status, 410);
  } finally {
    await stack.stop();
    rmSync(dataDir, { recursive: true, force: true, maxRetries: 5 });
  }
});

test('a finished match can keep its seed and raw actions private', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'bgc-private-replay-'));
  const stack = await startStack({ dataDir });
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(new URL(`/api/v1${path}`, stack.apiUrl), {
      method,
      headers: { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() };
  };
  try {
    const bundled = await bundleGame(join(root, 'checks/fixtures/hostile'));
    const rules = `globalThis.__bgc = (op) => JSON.stringify({
      setup: {}, view: { view: {}, legalMoves: [], activeSeats: [], outcome: { winners: [] }, publicReplay: false },
      status: { activeSeats: [], outcome: { winners: [] }, publicReplay: false },
      secrets: [], secretAudiences: {},
    }[op]);`;
    const files = { ...bundled.files, 'rules.js': Buffer.from(rules) };
    const publish = await call('POST', '/publish', {
      manifest: { ...bundled.manifest, minSeats: 2, maxSeats: 2 },
      files: Object.fromEntries(Object.entries(files).map(([path, bytes]) => [path, Buffer.from(bytes).toString('base64')])),
    });
    assert.equal(publish.status, 200);
    const table = await call('POST', '/tables', { linkToken: publish.body.linkToken, seats: 2 });
    assert.equal(table.status, 200);
    const replay = await call('GET', `/tables/${table.body.tableId}/replay`);
    assert.equal(replay.status, 403);
    assert.deepEqual(replay.body, { error: 'This game keeps its raw replay private.' });
    assert.equal((await call('GET', `/tables/${table.body.tableId}/log`)).status, 200);
  } finally {
    await stack.stop();
    rmSync(dataDir, { recursive: true, force: true, maxRetries: 5 });
  }
});

test('shell assets, generic UI frames, traversal rejection, and concurrent API requests', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'bgc-async-fs-'));
  const stack = await startStack({ dataDir });
  try {
    const spa = await fetch(`${stack.shellUrl}/`);
    assert.equal(spa.status, 200);
    assert.equal(spa.headers.get('content-type'), 'text/html; charset=utf-8');
    assert.equal(spa.headers.get('cache-control'), 'no-cache');
    assert.ok((await spa.text()).length > 0);

    const asset = await fetch(`${stack.shellUrl}/app.js`);
    assert.equal(asset.status, 200);
    assert.equal(asset.headers.get('content-type'), 'text/javascript; charset=utf-8');
    assert.equal(asset.headers.get('cache-control'), 'no-cache');
    assert.ok((await asset.arrayBuffer()).byteLength > 0);

    assert.equal((await fetch(`${stack.shellUrl}/does-not-exist.js`)).status, 404);
    assert.equal((await fetch(`${stack.shellUrl}/%2e%2e/package.json`)).status, 404, 'shell rejects path traversal');
    assert.equal((await fetch(`${stack.shellUrl}/%E0%A4%A`)).status, 400, 'shell handles malformed URI cleanly');

    // Publish a game without a custom UI so serveFrame serves files from generic-game/.
    const bundled = await bundleGame(join(root, 'checks/fixtures/hostile'));
    const rules = `globalThis.__bgc = (op) => JSON.stringify({
      setup: {}, view: { view: {}, legalMoves: [], activeSeats: [], outcome: { winners: [] } },
      status: { activeSeats: [], outcome: { winners: [] } },
      secrets: [], secretAudiences: {},
    }[op]);`;
    const files = { ...bundled.files, 'rules.js': Buffer.from(rules) };
    const manifest = { ...bundled.manifest, minSeats: 2, maxSeats: 2 };
    delete (manifest as Record<string, unknown>).ui;
    const pubRes = await fetch(`${stack.apiUrl}/api/v1/publish`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        manifest,
        files: Object.fromEntries(Object.entries(files).map(([path, bytes]) => [path, Buffer.from(bytes).toString('base64')])),
      }),
    });
    assert.equal(pubRes.status, 200);
    const pub = await pubRes.json() as { versionId: string };
    const encodedVersion = encodeURIComponent(pub.versionId);

    const genericHtml = await fetch(`${stack.sandboxUrl}/bundle/${encodedVersion}/ui/index.html`);
    assert.equal(genericHtml.status, 200);
    assert.equal(genericHtml.headers.get('content-type'), 'text/html; charset=utf-8');
    assert.equal(genericHtml.headers.get('cache-control'), 'no-cache');
    assert.match(genericHtml.headers.get('content-security-policy') ?? '', /connect-src 'none'/);
    assert.ok((await genericHtml.text()).length > 0);

    const genericJs = await fetch(`${stack.sandboxUrl}/bundle/${encodedVersion}/ui/main.js`);
    assert.equal(genericJs.status, 200);
    assert.equal(genericJs.headers.get('content-type'), 'text/javascript; charset=utf-8');
    assert.equal(genericJs.headers.get('cache-control'), 'no-cache');
    assert.ok((await genericJs.arrayBuffer()).byteLength > 0);

    assert.equal((await fetch(`${stack.sandboxUrl}/bundle/${encodedVersion}/ui/%2e%2e/index.html`)).status, 404, 'frame rejects path traversal');
    assert.equal((await fetch(`${stack.sandboxUrl}/bundle/${encodedVersion}/ui/missing.js`)).status, 404);
    assert.equal((await fetch(`${stack.sandboxUrl}/bundle/${encodedVersion}/ui/%E0%A4%A`)).status, 400, 'frame handles malformed URI cleanly');

    // Concurrent shell asset, generic frame, and API requests should all complete cleanly.
    const results = await Promise.all([
      ...Array.from({ length: 16 }, () => fetch(`${stack.shellUrl}/app.js`).then(async (r) => ({ status: r.status, len: (await r.arrayBuffer()).byteLength }))),
      ...Array.from({ length: 16 }, () => fetch(`${stack.sandboxUrl}/bundle/${encodedVersion}/ui/main.js`).then(async (r) => ({ status: r.status, len: (await r.arrayBuffer()).byteLength }))),
      ...Array.from({ length: 16 }, () => fetch(`${stack.apiUrl}/api/v1/versions/${encodedVersion}`).then(async (r) => ({ status: r.status, len: (await r.text()).length }))),
    ]);
    for (const r of results) {
      assert.equal(r.status, 200);
      assert.ok(r.len > 0);
    }
  } finally {
    await stack.stop();
    rmSync(dataDir, { recursive: true, force: true, maxRetries: 5 });
  }
});

test('stack.ts does not use synchronous readFileSync or statSync', async () => {
  const source = await readFile(resolve(import.meta.dirname, '../src/stack.ts'), 'utf8');
  assert.doesNotMatch(source, /\breadFileSync\b/, 'packages/runtime/src/stack.ts must not use readFileSync');
  assert.doesNotMatch(source, /\bstatSync\b/, 'packages/runtime/src/stack.ts must not use statSync');
});
