// The shell reaches the API on its own origin by default, or at the apiBase a host gives <Shell /> (ticket 62).
import { test } from 'node:test';
import assert from 'node:assert/strict';

test('apiUrl and wsUrl follow apiBase, and default to this origin', async () => {
  (globalThis as any).location = new URL('https://play.example/play/t/abc');
  const { apiUrl, setApiBase, wsUrl } = await import('../src/store.ts');
  assert.equal(apiUrl('/tables/t1'), '/api/v1/tables/t1');
  assert.equal(wsUrl('t1', 'a b'), 'wss://play.example/api/v1/tables/t1/ws?token=a%20b');
  setApiBase('http://host.test:8787/');
  assert.equal(apiUrl('/qr?data=x'), 'http://host.test:8787/api/v1/qr?data=x');
  assert.equal(wsUrl('t1', 'k'), 'ws://host.test:8787/api/v1/tables/t1/ws?token=k');
});

test('saveSeat surfaces private-mode storage failures and keeps an in-memory fallback', async () => {
  let warned = false;
  (globalThis as any).dispatchEvent = (ev: Event) => {
    if (ev.type === 'bgc:storage') warned = true;
    return true;
  };
  (globalThis as any).localStorage = {
    getItem: () => null,
    setItem: () => { throw new Error('QuotaExceededError'); },
    removeItem: () => {},
  };
  const { isStorageFailed, saveSeat, seats } = await import('../src/store.ts');
  const saved = saveSeat('tbl-private', 'tok-1', 'Maya');
  assert.deepEqual(saved, { token: 'tok-1', nickname: 'Maya' });
  assert.equal(isStorageFailed(), true);
  assert.equal(warned, true);
  assert.deepEqual(seats()['tbl-private'], { token: 'tok-1', nickname: 'Maya' });
});
