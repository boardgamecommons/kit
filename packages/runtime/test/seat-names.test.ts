// Verifies that POST /tables/:id/join notifies MatchRoom, populates Frame.seatNames, broadcasts to connected
// sockets immediately, exposes seatNames on public-frame, and persists across a room restart.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { bundleGame } from '../../cli/src/bundle.ts';
import { startStack } from '../src/stack.ts';

const root = resolve(import.meta.dirname, '../../..');

test('joining a table updates Frame.seatNames and broadcasts a fresh frame to connected players', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'bgc-seat-names-'));
  const stack = await startStack({ dataDir });
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(`${stack.apiUrl}${path}`, {
      method,
      headers: { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, body: (await res.json()) as any };
  };
  try {
    const bundled = await bundleGame(join(root, 'checks/fixtures/hostile'));
    const pub = await call('POST', '/api/v1/publish', {
      manifest: { ...bundled.manifest, minSeats: 2, maxSeats: 2 },
      files: Object.fromEntries(Object.entries(bundled.files).map(([p, b]) => [p, Buffer.from(b).toString('base64')])),
    });
    assert.equal(pub.status, 200);
    const { body: table } = await call('POST', '/api/v1/tables', { linkToken: pub.body.linkToken, seats: 2 });

    const s0 = await call('POST', `/api/v1/tables/${table.tableId}/join`, { nickname: 'Alex' });
    assert.equal(s0.status, 200);

    const ws = new WebSocket(`${stack.apiUrl.replace('http', 'ws')}/api/v1/tables/${table.tableId}/ws?token=${s0.body.token}`);
    const inbox: any[] = [];
    const waiting: ((m: any) => void)[] = [];
    ws.addEventListener('message', (e) => {
      const m = JSON.parse(String(e.data));
      if (waiting.length) waiting.shift()!(m);
      else inbox.push(m);
    });
    const next = () => new Promise<any>((done) => (inbox.length ? done(inbox.shift()) : waiting.push(done)));

    const initial = await next();
    assert.equal(initial.t, 'lobby');
    assert.deepEqual(initial.lobby.seatNames, { s0: 'Alex' });

    // A second player joins: the match starts and s0's live WebSocket receives a broadcast frame with both nicknames.
    const s1 = await call('POST', `/api/v1/tables/${table.tableId}/join`, { nickname: 'Maya' });
    assert.equal(s1.status, 200);
    const updated = (await next()).frame;
    assert.equal(updated.seq, 0);
    assert.deepEqual(updated.seatNames, { s0: 'Alex', s1: 'Maya' });
    ws.close();

    // Spectator public-frame also includes seatNames.
    const spec = await call('GET', `/api/v1/tables/${table.tableId}/public-frame`);
    assert.equal(spec.status, 200);
    assert.deepEqual(spec.body.seatNames, { s0: 'Alex', s1: 'Maya' });

    // Restart preserves seatNames in SQLite.
    await stack.restart();
    const afterRestart = await call('GET', `/api/v1/tables/${table.tableId}/public-frame`);
    assert.equal(afterRestart.status, 200);
    assert.deepEqual(afterRestart.body.seatNames, { s0: 'Alex', s1: 'Maya' });
  } finally {
    await stack.stop();
    rmSync(dataDir, { recursive: true, force: true, maxRetries: 5 });
  }
});
