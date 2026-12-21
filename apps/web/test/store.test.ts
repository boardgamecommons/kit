// The shell reaches the API on its own origin by default, or at the apiBase a host gives <Shell /> (ticket 62).
import { test } from 'node:test';
import assert from 'node:assert/strict';

test('apiUrl and wsUrl follow apiBase, and default to this origin', async () => {
  (globalThis as any).location = new URL('https://play.example/play/t/abc');
  const { apiUrl, setApiBase, wsUrl } = await import('../src/store.ts');
  assert.equal(apiUrl('/tables/t1'), '/api/v1/tables/t1');
  assert.equal(wsUrl('t1', 'a b'), 'wss://play.example/api/v1/tables/t1/ws?token=a%20b');
  assert.equal(wsUrl('t1', null), 'wss://play.example/api/v1/tables/t1/ws');
  assert.equal(wsUrl('t1'), 'wss://play.example/api/v1/tables/t1/ws');
  setApiBase('http://host.test:8787/');
  assert.equal(apiUrl('/qr?data=x'), 'http://host.test:8787/api/v1/qr?data=x');
  assert.equal(wsUrl('t1', 'k'), 'ws://host.test:8787/api/v1/tables/t1/ws?token=k');
  assert.equal(wsUrl('t1', null), 'ws://host.test:8787/api/v1/tables/t1/ws');
});

test('removeSeat deletes individual entries from localStorage[bgc:seats] safely', async () => {
  const backing = new Map<string, string>();
  const prevStorage = (globalThis as any).localStorage;
  let failWrites = false;
  (globalThis as any).localStorage = {
    getItem: (k: string) => backing.get(k) ?? null,
    setItem: (k: string, v: string) => {
      if (failWrites) throw new Error('QuotaExceededError');
      backing.set(k, v);
    },
    removeItem: (k: string) => backing.delete(k),
  };
  try {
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
  } finally {
    (globalThis as any).localStorage = prevStorage;
  }
});

test('saveSeat surfaces private-mode storage failures and keeps an in-memory fallback', async () => {
  const prevStorage = (globalThis as any).localStorage;
  const prevDispatch = (globalThis as any).dispatchEvent;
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
  try {
    const { isStorageFailed, saveSeat, seats } = await import('../src/store.ts');
    const saved = saveSeat('tbl-private', 'tok-1', 'Maya');
    assert.deepEqual(saved, { token: 'tok-1', nickname: 'Maya' });
    assert.equal(isStorageFailed(), true);
    assert.equal(warned, true);
    assert.deepEqual(seats()['tbl-private'], { token: 'tok-1', nickname: 'Maya' });
  } finally {
    (globalThis as any).dispatchEvent = prevDispatch;
    (globalThis as any).localStorage = prevStorage;
  }
});

test('settings defaults muted to false, persists bgc:settings, and dispatches bgc:settings', async () => {
  const bag = new Map<string, string>();
  const prevStorage = (globalThis as any).localStorage;
  const prevDispatch = (globalThis as any).dispatchEvent;
  const dispatched: string[] = [];
  (globalThis as any).localStorage = {
    getItem: (k: string) => (bag.has(k) ? bag.get(k)! : null),
    setItem: (k: string, v: string) => { bag.set(k, String(v)); },
    removeItem: (k: string) => { bag.delete(k); },
  };
  (globalThis as any).dispatchEvent = (ev: Event) => {
    dispatched.push(ev.type);
    return true;
  };
  try {
    const { saveSettings, settings } = await import(`../src/store.ts?t=${Date.now()}`);
    assert.deepEqual(settings(), { text: 100, motion: '1x', muted: false, turnSound: true, notifications: false });

    saveSettings({ text: 150, motion: '2x', contrast: 'more', muted: true, ambient: false, volume: 0.4 });
    assert.deepEqual(dispatched, ['bgc:settings']);
    assert.deepEqual(JSON.parse(bag.get('bgc:settings')!), {
      text: 150,
      motion: '2x',
      contrast: 'more',
      muted: true,
      ambient: false,
      volume: 0.4,
    });
    assert.equal(settings().muted, true);
    assert.equal(settings().contrast, 'more');

    // External update to localStorage['bgc:settings'] (e.g. from storefront) is reflected on read.
    bag.set('bgc:settings', JSON.stringify({ text: 150, motion: '2x', contrast: 'standard', muted: false }));
    assert.equal(settings().contrast, 'standard');
    assert.equal(settings().muted, false);
  } finally {
    (globalThis as any).dispatchEvent = prevDispatch;
    (globalThis as any).localStorage = prevStorage;
  }
});
