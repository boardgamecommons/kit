// The runtime end to end on the hostile fixture (it imports only core, so it bundles without the games).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { bundleGame } from '../../cli/src/bundle.ts';
import { openCatalog } from '../src/catalog-node.ts';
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

    const open = (token: string) => {
      const ws = new WebSocket(`${stack.apiUrl.replace('http', 'ws')}/api/v1/tables/${table.tableId}/ws?token=${token}`);
      const inbox: any[] = [];
      const waiting: ((m: any) => void)[] = [];
      ws.addEventListener('message', (e) => (waiting.length ? waiting.shift()!(JSON.parse(String(e.data))) : inbox.push(JSON.parse(String(e.data)))));
      const next = () => new Promise<any>((done) => (inbox.length ? done(inbox.shift()) : waiting.push(done)));
      return { ws, next };
    };
    const a = open(seat.body.token);
    assert.equal((await a.next()).frame.seq, 0);
    a.ws.send(JSON.stringify({ t: 'move', move: { kind: 'ok' }, clientMoveId: 'm1' }));
    const moved = (await a.next()).frame;
    assert.equal(moved.seq, 1);
    assert.ok(!JSON.stringify(moved).includes('seed'));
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
    const stranger = open('wrong');
    await new Promise((done) => stranger.ws.addEventListener('close', done));
    assert.equal(stranger.ws.readyState, WebSocket.CLOSED, 'a bad seat token never gets a socket');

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

    assert.equal((await call('POST', `/api/v1/versions/${encodeURIComponent(pub.body.versionId)}/revoke`, { reason: 'test' })).status, 200);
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

test('a finished match serves its replay seed and rejects WebSocket undo without clearing recorded winners', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'bgc-post-outcome-undo-'));
  const stack = await startStack({ dataDir });
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(new URL(`/api/v1${path}`, stack.apiUrl), {
      method,
      headers: { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() as any };
  };
  try {
    const bundled = await bundleGame(join(root, 'checks/fixtures/hostile'));
    const rules = `globalThis.__bgc = (op, raw) => {
      const a = JSON.parse(raw);
      const status = (s) => (s.done ? { activeSeats: [], outcome: { winners: ['s0'] } } : { activeSeats: ['s0'], outcome: null });
      if (op === 'setup') return JSON.stringify({ done: false });
      if (op === 'status') return JSON.stringify(status(a.state));
      if (op === 'view') return JSON.stringify({ ...status(a.state), view: a.state, legalMoves: !a.state.done && a.seat === 's0' ? [{ kind: 'win' }] : [] });
      if (op === 'apply') {
        const legal = !a.state.done && a.seat === 's0' && a.move && a.move.kind === 'win';
        return JSON.stringify(legal ? { ok: true, legal: true, state: { done: true }, events: [{ type: 'won', seat: a.seat }] } : { ok: false, legal: false, error: 'Illegal move.' });
      }
      if (op === 'bot') return JSON.stringify({ kind: 'win' });
      if (op === 'abandon') return JSON.stringify({ done: true });
      if (op === 'secrets') return '[]';
      if (op === 'secretAudiences') return '{}';
      throw new Error('unknown op ' + op);
    };`;
    const files = { ...bundled.files, 'rules.js': Buffer.from(rules) };
    const publish = await call('POST', '/publish', {
      manifest: { ...bundled.manifest, minSeats: 2, maxSeats: 2 },
      files: Object.fromEntries(Object.entries(files).map(([path, bytes]) => [path, Buffer.from(bytes).toString('base64')])),
    });
    assert.equal(publish.status, 200);

    const table = await call('POST', '/tables', { linkToken: publish.body.linkToken, seats: 2 });
    assert.equal(table.status, 200);
    const s0 = await call('POST', `/tables/${table.body.tableId}/join`, { nickname: 'a' });
    assert.equal(s0.status, 200);
    assert.equal((await call('POST', `/tables/${table.body.tableId}/join`, { nickname: 'b' })).status, 200);

    const ws = new WebSocket(`${stack.apiUrl.replace('http', 'ws')}/api/v1/tables/${table.body.tableId}/ws?token=${s0.body.token}`);
    const inbox: any[] = [];
    const waiting: ((m: any) => void)[] = [];
    ws.addEventListener('message', (e) => (waiting.length ? waiting.shift()!(JSON.parse(String(e.data))) : inbox.push(JSON.parse(String(e.data)))));
    const next = () => new Promise<any>((done) => (inbox.length ? done(inbox.shift()) : waiting.push(done)));

    try {
      assert.equal((await next()).frame.seq, 0);
      ws.send(JSON.stringify({ t: 'move', move: { kind: 'win' }, clientMoveId: 'win-1' }));
      const finished = (await next()).frame;
      assert.equal(finished.seq, 1);
      assert.deepEqual(finished.outcome, { winners: ['s0'] });
      assert.equal(finished.canUndo, false);

      const replay = await call('GET', `/tables/${table.body.tableId}/replay`);
      assert.equal(replay.status, 200);
      assert.equal(typeof replay.body.seed, 'string');
      assert.ok(replay.body.seed.length > 0);

      ws.send(JSON.stringify({ t: 'undo' }));
      const refused = await next();
      assert.equal(refused.t, 'error');

      ws.send(JSON.stringify({ t: 'sync' }));
      const synced = (await next()).frame;
      assert.equal(synced.seq, 1);
      assert.deepEqual(synced.outcome, { winners: ['s0'] });
    } finally {
      ws.close();
    }

    const catalog = openCatalog(join(dataDir, 'catalog.sqlite'));
    try {
      const row = catalog.table(table.body.tableId);
      assert.ok(row);
      assert.notEqual(row.ended, null);
      assert.equal(row.winners, JSON.stringify(['s0']));
    } finally {
      catalog.close();
    }
  } finally {
    await stack.stop();
    rmSync(dataDir, { recursive: true, force: true, maxRetries: 5 });
  }
});

test('WebSocket broadcasts send incremental log deltas, full snapshots on undo/sync/reconnect, and spectator afterSeq deltas', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'bgc-deltas-'));
  const stack = await startStack({ dataDir });
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(`${stack.apiUrl}${path}`, {
      method,
      headers: { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() as any };
  };
  const open = (tableId: string, token: string) => {
    const ws = new WebSocket(`${stack.apiUrl.replace('http', 'ws')}/api/v1/tables/${tableId}/ws?token=${token}`);
    const inbox: any[] = [];
    const waiting: ((m: any) => void)[] = [];
    ws.addEventListener('message', (e) => (waiting.length ? waiting.shift()!(JSON.parse(String(e.data))) : inbox.push(JSON.parse(String(e.data)))));
    const next = () => new Promise<any>((done) => (inbox.length ? done(inbox.shift()) : waiting.push(done)));
    return { ws, next };
  };
  try {
    const bundled = await bundleGame(join(root, 'checks/fixtures/hostile'));
    const pub = await call('POST', '/api/v1/publish', {
      manifest: { ...bundled.manifest, minSeats: 2, maxSeats: 2 },
      files: Object.fromEntries(Object.entries(bundled.files).map(([p, b]) => [p, Buffer.from(b).toString('base64')])),
    });
    assert.equal(pub.status, 200);
    const { body: table } = await call('POST', '/api/v1/tables', { linkToken: pub.body.linkToken, seats: 2 });
    const s0 = await call('POST', `/api/v1/tables/${table.tableId}/join`, { nickname: 'Alice' });
    const s1 = await call('POST', `/api/v1/tables/${table.tableId}/join`, { nickname: 'Bob' });

    const a = open(table.tableId, s0.body.token);
    const b = open(table.tableId, s1.body.token);

    // Initial connect returns full snapshot without logFromSeq.
    const initA = await a.next();
    const initB = await b.next();
    assert.equal(initA.t, 'frame');
    assert.equal(initA.logFromSeq, undefined);
    assert.equal(initA.frame.seq, 0);
    assert.deepEqual(initA.frame.log, []);
    assert.equal(initB.logFromSeq, undefined);
    assert.equal(initB.frame.seq, 0);

    // Move 1 -> delta from seq 0 with only seq 1.
    a.ws.send(JSON.stringify({ t: 'move', move: { kind: 'ok' }, clientMoveId: 'd1' }));
    const m1A = await a.next();
    const m1B = await b.next();
    assert.equal(m1A.logFromSeq, 0);
    assert.equal(m1A.frame.seq, 1);
    assert.deepEqual(m1A.frame.log.map((e: any) => e.seq), [1]);
    assert.equal(m1B.logFromSeq, 0);
    assert.deepEqual(m1B.frame.log.map((e: any) => e.seq), [1]);

    // Move 2 -> delta from seq 1 with ONLY seq 2 (not [1, 2]).
    b.ws.send(JSON.stringify({ t: 'move', move: { kind: 'ok' }, clientMoveId: 'd2' }));
    const m2A = await a.next();
    const m2B = await b.next();
    assert.equal(m2A.logFromSeq, 1);
    assert.equal(m2A.frame.seq, 2);
    assert.deepEqual(m2A.frame.log.map((e: any) => e.seq), [2]);
    assert.equal(m2B.logFromSeq, 1);
    assert.deepEqual(m2B.frame.log.map((e: any) => e.seq), [2]);

    // Move 3 -> delta from seq 2 with ONLY seq 3.
    a.ws.send(JSON.stringify({ t: 'move', move: { kind: 'ok' }, clientMoveId: 'd3' }));
    const m3A = await a.next();
    const m3B = await b.next();
    assert.equal(m3A.logFromSeq, 2);
    assert.equal(m3A.frame.seq, 3);
    assert.deepEqual(m3A.frame.log.map((e: any) => e.seq), [3]);
    assert.equal(m3B.logFromSeq, 2);
    assert.deepEqual(m3B.frame.log.map((e: any) => e.seq), [3]);

    // Spectator endpoint: full without afterSeq, delta with afterSeq=1, empty with afterSeq=3.
    const specFull = await call('GET', `/api/v1/tables/${table.tableId}/public-frame`);
    assert.equal(specFull.status, 200);
    assert.deepEqual(specFull.body.log.map((e: any) => e.seq), [1, 2, 3]);
    const specDelta = await call('GET', `/api/v1/tables/${table.tableId}/public-frame?afterSeq=1`);
    assert.equal(specDelta.status, 200);
    assert.equal(specDelta.body.seq, 3);
    assert.deepEqual(specDelta.body.log.map((e: any) => e.seq), [2, 3]);
    const specSame = await call('GET', `/api/v1/tables/${table.tableId}/public-frame?afterSeq=3`);
    assert.equal(specSame.status, 200);
    assert.equal(specSame.body.seq, 3);
    assert.deepEqual(specSame.body.log, []);

    // Undo move 3 -> full snapshot without logFromSeq, log has [1, 2].
    a.ws.send(JSON.stringify({ t: 'undo' }));
    const undoA = await a.next();
    const undoB = await b.next();
    assert.equal(undoA.logFromSeq, undefined);
    assert.equal(undoA.frame.seq, 2);
    assert.deepEqual(undoA.frame.log.map((e: any) => e.seq), [1, 2]);
    assert.equal(undoB.logFromSeq, undefined);
    assert.equal(undoB.frame.seq, 2);
    assert.deepEqual(undoB.frame.log.map((e: any) => e.seq), [1, 2]);

    // Spectator with stale afterSeq=3 after undo -> falls back to full snapshot [1, 2].
    const specAfterUndo = await call('GET', `/api/v1/tables/${table.tableId}/public-frame?afterSeq=3`);
    assert.equal(specAfterUndo.status, 200);
    assert.equal(specAfterUndo.body.seq, 2);
    assert.deepEqual(specAfterUndo.body.log.map((e: any) => e.seq), [1, 2]);

    // Sync returns full snapshot without logFromSeq.
    a.ws.send(JSON.stringify({ t: 'sync' }));
    const synced = await a.next();
    assert.equal(synced.logFromSeq, undefined);
    assert.equal(synced.frame.seq, 2);
    assert.deepEqual(synced.frame.log.map((e: any) => e.seq), [1, 2]);

    // Reconnect returns full snapshot without logFromSeq matching all prior moves.
    const a2 = open(table.tableId, s0.body.token);
    const reconnected = await a2.next();
    assert.equal(reconnected.logFromSeq, undefined);
    assert.equal(reconnected.frame.seq, 2);
    assert.deepEqual(reconnected.frame.log.map((e: any) => e.seq), [1, 2]);

    a.ws.close();
    b.ws.close();
    a2.ws.close();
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
