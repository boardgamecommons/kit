// Persistent room chat and quick reactions in MatchRoom: broadcast, SQLite history cap (100),
// deduplication, validation, per-seat rate limits, sync, restart persistence, and rules isolation.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { ServerMessage } from '@boardgamecommons/core';
import { bundleGame } from '../../cli/src/bundle.ts';
import { startStack } from '../src/stack.ts';

const root = resolve(import.meta.dirname, '../../..');

function openSocket(apiUrl: string, tableId: string, token: string) {
  const ws = new WebSocket(`${apiUrl.replace('http', 'ws')}/api/v1/tables/${tableId}/ws?token=${token}`);
  const inbox: ServerMessage[] = [];
  const waiting: { pred: (m: ServerMessage) => boolean; done: (m: ServerMessage) => void }[] = [];
  ws.addEventListener('message', (e) => {
    const msg = JSON.parse(String(e.data)) as ServerMessage;
    const idx = waiting.findIndex((w) => w.pred(msg));
    if (idx >= 0) waiting.splice(idx, 1)[0].done(msg);
    else inbox.push(msg);
  });
  const next = (pred: (m: ServerMessage) => boolean = () => true, timeoutMs = 5000) =>
    new Promise<ServerMessage>((done, fail) => {
      const idx = inbox.findIndex(pred);
      if (idx >= 0) return done(inbox.splice(idx, 1)[0]);
      const timer = setTimeout(() => fail(new Error('timed out waiting for WebSocket message')), timeoutMs);
      waiting.push({ pred, done: (m) => (clearTimeout(timer), done(m)) });
    });
  return { ws, next };
}

test('room chat and quick reactions broadcast, validate, rate-limit, persist across restart, and never alter match state', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'bgc-chat-'));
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
    const manifest = { ...bundled.manifest, minSeats: 2, maxSeats: 2 };
    const pub = await call('POST', '/api/v1/publish', {
      manifest,
      files: Object.fromEntries(Object.entries(bundled.files).map(([p, b]) => [p, Buffer.from(b).toString('base64')])),
    });
    assert.equal(pub.status, 200);

    const { body: table } = await call('POST', '/api/v1/tables', { linkToken: pub.body.linkToken, seats: 2 });
    const s0 = (await call('POST', `/api/v1/tables/${table.tableId}/join`, { nickname: 'Maya' })).body;
    const s1 = (await call('POST', `/api/v1/tables/${table.tableId}/join`, { nickname: 'Leo' })).body;

    const a = openSocket(stack.apiUrl, table.tableId, s0.token);
    const b = openSocket(stack.apiUrl, table.tableId, s1.token);

    // Initial connect sends frame followed by chat-history.
    assert.equal((await a.next((m) => m.t === 'frame') as Extract<ServerMessage, { t: 'frame' }>).frame.seq, 0);
    assert.deepEqual(await a.next((m) => m.t === 'chat-history'), { t: 'chat-history', messages: [] });
    assert.equal((await b.next((m) => m.t === 'frame') as Extract<ServerMessage, { t: 'frame' }>).frame.seq, 0);
    assert.deepEqual(await b.next((m) => m.t === 'chat-history'), { t: 'chat-history', messages: [] });

    // 1. Live chat broadcast + trimming + plain-text preservation.
    a.ws.send(JSON.stringify({ t: 'chat', text: '  <b>Suspicious crate!</b>  ', clientMessageId: 'c1' }));
    const aChat = (await a.next((m) => m.t === 'chat')) as Extract<ServerMessage, { t: 'chat' }>;
    const bChat = (await b.next((m) => m.t === 'chat')) as Extract<ServerMessage, { t: 'chat' }>;
    assert.equal(aChat.message.id, 'c1');
    assert.equal(aChat.message.seat, 's0');
    assert.equal(aChat.message.text, '<b>Suspicious crate!</b>');
    assert.deepEqual(bChat.message, aChat.message);

    // 2. Deduplication by clientMessageId (echoes to sender without creating a second entry).
    a.ws.send(JSON.stringify({ t: 'chat', text: 'different text same id', clientMessageId: 'c1' }));
    const dup = (await a.next((m) => m.t === 'chat')) as Extract<ServerMessage, { t: 'chat' }>;
    assert.equal(dup.message.text, '<b>Suspicious crate!</b>');

    // 3. Validation: empty and > 280 chars return plain-text errors without closing socket.
    a.ws.send(JSON.stringify({ t: 'chat', text: '   ', clientMessageId: 'c-empty' }));
    const emptyErr = (await a.next((m) => m.t === 'error')) as Extract<ServerMessage, { t: 'error' }>;
    assert.equal(emptyErr.clientMessageId, 'c-empty');
    assert.match(emptyErr.error, /message/i);

    a.ws.send(JSON.stringify({ t: 'chat', text: 'x'.repeat(281), clientMessageId: 'c-long' }));
    const longErr = (await a.next((m) => m.t === 'error')) as Extract<ServerMessage, { t: 'error' }>;
    assert.equal(longErr.clientMessageId, 'c-long');
    assert.match(longErr.error, /280/);

    // 4. Per-seat chat rate limit: 5 messages per 10 seconds; 6th returns error without disconnecting.
    for (let i = 2; i <= 5; i++) {
      a.ws.send(JSON.stringify({ t: 'chat', text: `msg ${i}`, clientMessageId: `c${i}` }));
      await a.next((m) => m.t === 'chat' && m.message.id === `c${i}`);
      await b.next((m) => m.t === 'chat' && m.message.id === `c${i}`);
    }
    a.ws.send(JSON.stringify({ t: 'chat', text: 'msg 6 rate limited', clientMessageId: 'c6' }));
    const rateErr = (await a.next((m) => m.t === 'error')) as Extract<ServerMessage, { t: 'error' }>;
    assert.equal(rateErr.clientMessageId, 'c6');
    assert.match(rateErr.error, /quickly/i);
    assert.equal(a.ws.readyState, WebSocket.OPEN);

    // Other seat (s1) is not affected by s0's rate limit.
    b.ws.send(JSON.stringify({ t: 'chat', text: 'Hello from Leo', clientMessageId: 'b1' }));
    const bBroadcast = (await a.next((m) => m.t === 'chat' && m.message.id === 'b1')) as Extract<ServerMessage, { t: 'chat' }>;
    assert.equal(bBroadcast.message.seat, 's1');
    await b.next((m) => m.t === 'chat' && m.message.id === 'b1');

    // 5. Quick reactions broadcast to all connected seats and enforce 1 per 2s per-seat limit.
    a.ws.send(JSON.stringify({ t: 'reaction', reaction: 'suspicious' }));
    const rA = (await a.next((m) => m.t === 'reaction')) as Extract<ServerMessage, { t: 'reaction' }>;
    const rB = (await b.next((m) => m.t === 'reaction')) as Extract<ServerMessage, { t: 'reaction' }>;
    assert.equal(rA.event.seat, 's0');
    assert.equal(rA.event.reaction, 'suspicious');
    assert.deepEqual(rB.event, rA.event);

    a.ws.send(JSON.stringify({ t: 'reaction', reaction: 'clap' }));
    const reactRateErr = (await a.next((m) => m.t === 'error')) as Extract<ServerMessage, { t: 'error' }>;
    assert.match(reactRateErr.error, /reaction/i);
    assert.equal(a.ws.readyState, WebSocket.OPEN);

    b.ws.send(JSON.stringify({ t: 'reaction', reaction: 'invalid-emoji' }));
    const invalidReactErr = (await b.next((m) => m.t === 'error')) as Extract<ServerMessage, { t: 'error' }>;
    assert.match(invalidReactErr.error, /quick reactions/i);

    // 6. Sync returns both frame and chat-history; MatchRecord seq & log remain untouched (seq 0, empty log).
    a.ws.send(JSON.stringify({ t: 'sync' }));
    const syncFrame = (await a.next((m) => m.t === 'frame')) as Extract<ServerMessage, { t: 'frame' }>;
    const syncHist = (await a.next((m) => m.t === 'chat-history')) as Extract<ServerMessage, { t: 'chat-history' }>;
    assert.equal(syncFrame.frame.seq, 0);
    assert.equal(syncFrame.frame.log.length, 0);
    assert.deepEqual(syncHist.messages.map((m) => m.id), ['c1', 'c2', 'c3', 'c4', 'c5', 'b1']);
    assert.deepEqual((await call('GET', `/api/v1/tables/${table.tableId}/log`)).body.log, []);

    a.ws.close();
    b.ws.close();

    // 7. Persistence across room restart: reloading a seated client restores chat history from SQLite.
    await stack.restart();
    const reconnected = openSocket(stack.apiUrl, table.tableId, s0.token);
    await reconnected.next((m) => m.t === 'frame');
    const restored = (await reconnected.next((m) => m.t === 'chat-history')) as Extract<ServerMessage, { t: 'chat-history' }>;
    assert.deepEqual(restored.messages.map((m) => m.id), ['c1', 'c2', 'c3', 'c4', 'c5', 'b1']);
    reconnected.ws.close();
  } finally {
    await stack.stop();
    rmSync(dataDir, { recursive: true, force: true, maxRetries: 5 });
  }
});

test('room chat history is capped at the 100 most recent messages in SQLite', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'bgc-chat-cap-'));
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
    // 11 seats * 5 messages/seat across two 10s rate-limit windows = 110 messages (also proves rate limit resets after 10s).
    const manifest = { ...bundled.manifest, minSeats: 11, maxSeats: 11 };
    const pub = await call('POST', '/api/v1/publish', {
      manifest,
      files: Object.fromEntries(Object.entries(bundled.files).map(([p, b]) => [p, Buffer.from(b).toString('base64')])),
    });
    assert.equal(pub.status, 200);
    const { body: table } = await call('POST', '/api/v1/tables', { linkToken: pub.body.linkToken, seats: 11 });

    const tokens: string[] = [];
    for (let seatIdx = 0; seatIdx < 11; seatIdx++) {
      const joined = (await call('POST', `/api/v1/tables/${table.tableId}/join`, { nickname: `P${seatIdx}` })).body;
      tokens.push(joined.token);
    }

    let seq = 0;
    const sendBatch = async () => {
      for (const tok of tokens) {
        const client = openSocket(stack.apiUrl, table.tableId, tok);
        await client.next((m) => m.t === 'frame');
        await client.next((m) => m.t === 'chat-history');
        for (let k = 0; k < 5; k++) {
          seq++;
          const id = `m-${seq}`;
          client.ws.send(JSON.stringify({ t: 'chat', text: `Message ${seq}`, clientMessageId: id }));
          await client.next((m) => m.t === 'chat' && m.message.id === id);
        }
        client.ws.close();
      }
    };

    await sendBatch();
    await new Promise((r) => setTimeout(r, 10_100));
    await sendBatch();

    const viewer = openSocket(stack.apiUrl, table.tableId, tokens[0]);
    await viewer.next((m) => m.t === 'frame');
    const hist = (await viewer.next((m) => m.t === 'chat-history')) as Extract<ServerMessage, { t: 'chat-history' }>;
    assert.equal(hist.messages.length, 100);
    assert.equal(hist.messages[0].id, 'm-11');
    assert.equal(hist.messages[99].id, 'm-110');
    viewer.ws.close();
  } finally {
    await stack.stop();
    rmSync(dataDir, { recursive: true, force: true, maxRetries: 5 });
  }
});
