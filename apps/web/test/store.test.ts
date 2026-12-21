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

test('testerId persists in localStorage and api() preserves status, code, resetsAt, and openTableId', async () => {
  const storage = new Map<string, string>();
  (globalThis as any).localStorage = {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => storage.set(k, v),
  };
  const { api, setApiBase, testerId } = await import('../src/store.ts');
  setApiBase('http://host.test:8787');

  const first = testerId();
  assert.ok(first.length >= 8);
  assert.equal(testerId(), first);
  assert.equal(storage.get('bgc:testerId'), first);

  const origFetch = globalThis.fetch;
  try {
    (globalThis as any).fetch = async () =>
      new Response(
        JSON.stringify({
          error: 'This private link already has its 50 testers.',
          code: 'TESTER_CAP_REACHED',
          resetsAt: '2027-01-01T00:00:00.000Z',
          openTableId: 'tbl123',
        }),
        { status: 403, headers: { 'content-type': 'application/json' } },
      );
    const err = await api('POST', '/tables', { linkToken: 'abc' });
    assert.deepEqual(err, {
      error: 'This private link already has its 50 testers.',
      status: 403,
      code: 'TESTER_CAP_REACHED',
      resetsAt: '2027-01-01T00:00:00.000Z',
      openTableId: 'tbl123',
    });
  } finally {
    globalThis.fetch = origFetch;
  }
});
