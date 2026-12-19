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

test('removeSeat deletes individual entries from localStorage[bgc:seats] safely', async () => {
  const backing = new Map<string, string>();
  let failWrites = false;
  (globalThis as any).localStorage = {
    getItem: (k: string) => backing.get(k) ?? null,
    setItem: (k: string, v: string) => {
      if (failWrites) throw new Error('QuotaExceededError');
      backing.set(k, v);
    },
    removeItem: (k: string) => backing.delete(k),
  };
  const { seats, saveSeat, removeSeat } = await import('../src/store.ts');
  saveSeat('table-a', 'tok-a', 'Alice');
  saveSeat('table-b', 'tok-b', 'Alice');
  assert.deepEqual(Object.keys(seats()).sort(), ['table-a', 'table-b']);

  removeSeat('table-a');
  assert.deepEqual(seats(), { 'table-b': { token: 'tok-b', nickname: 'Alice' } });

  // No-op for unknown id
  removeSeat('table-missing');
  assert.deepEqual(seats(), { 'table-b': { token: 'tok-b', nickname: 'Alice' } });

  // Does not throw when localStorage writes fail (e.g. private browsing)
  failWrites = true;
  assert.doesNotThrow(() => removeSeat('table-b'));
});
