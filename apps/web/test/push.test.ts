import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import vm from 'node:vm';
import { getPushSupport, pushSupportMessage, urlBase64ToUint8Array } from '../src/push.ts';

test('getPushSupport detects supported, denied, iOS Safari Home Screen requirement, and unsupported browsers', () => {
  const grantedNotif = { permission: 'granted' } as unknown as typeof Notification;
  const deniedNotif = { permission: 'denied' } as unknown as typeof Notification;

  assert.equal(
    getPushSupport({
      notification: grantedNotif,
      nav: { userAgent: 'Mozilla/5.0 Chrome/126', serviceWorker: {} as ServiceWorkerContainer },
      win: { PushManager: function PushManager() {} },
    }),
    'supported',
  );

  assert.equal(
    getPushSupport({
      notification: deniedNotif,
      nav: { userAgent: 'Mozilla/5.0 Chrome/126', serviceWorker: {} as ServiceWorkerContainer },
      win: { PushManager: function PushManager() {} },
    }),
    'denied',
  );

  // iOS Safari in regular browser tab (not standalone, no PushManager)
  const iosTab = getPushSupport({
    notification: undefined,
    nav: { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15', standalone: false },
    win: { matchMedia: () => ({ matches: false } as MediaQueryList) },
  });
  assert.equal(iosTab, 'ios-home-screen-required');
  assert.match(pushSupportMessage(iosTab), /Home Screen/i);

  // iOS Safari installed to Home Screen with PushManager
  const iosStandalone = getPushSupport({
    notification: grantedNotif,
    nav: { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X)', standalone: true, serviceWorker: {} as ServiceWorkerContainer },
    win: { PushManager: function PushManager() {} },
  });
  assert.equal(iosStandalone, 'supported');

  // Desktop browser with Notification but no PushManager
  const noPush = getPushSupport({
    notification: grantedNotif,
    nav: { userAgent: 'Mozilla/5.0', serviceWorker: undefined },
    win: {},
  });
  assert.equal(noPush, 'push-unsupported');
  assert.match(pushSupportMessage(noPush), /tab is open/i);
});

test('urlBase64ToUint8Array decodes base64url VAPID keys accurately', () => {
  const bytes = urlBase64ToUint8Array('BAECAwQFBgc');
  assert.deepEqual([...bytes], [4, 1, 2, 3, 4, 5, 6, 7]);
});

test('apps/web/build.ts emits sw.js with push tag collapsing and notificationclick routing', async () => {
  const outDir = mkdtempSync(join(tmpdir(), 'bgc-web-sw-'));
  try {
    execFileSync(process.execPath, [resolve(import.meta.dirname, '../build.ts'), '--out', outDir], { stdio: 'pipe' });
    const swSource = readFileSync(join(outDir, 'sw.js'), 'utf8');
    const listeners: Record<string, (ev: any) => void> = {};
    const shown: { title: string; opts: any }[] = [];
    const opened: string[] = [];
    let focused = false;

    const self = {
      location: { origin: 'https://host.example' },
      addEventListener: (type: string, fn: (ev: any) => void) => (listeners[type] = fn),
      skipWaiting: () => {},
      registration: {
        showNotification: async (title: string, opts: any) => shown.push({ title, opts }),
      },
      clients: {
        claim: async () => {},
        matchAll: async () => [
          {
            url: 'https://host.example/t/abc123def456',
            focus: async () => {
              focused = true;
            },
          },
        ],
        openWindow: async (url: string) => {
          opened.push(url);
        },
      },
    };
    vm.runInNewContext(swSource, { self, URL });
    assert.equal(typeof listeners.push, 'function');
    assert.equal(typeof listeners.notificationclick, 'function');

    // Push event collapses by table tag
    const pending: Promise<unknown>[] = [];
    listeners.push({
      data: {
        json: () => ({
          kind: 'turn',
          gameName: 'Hex',
          tableId: 'abc123def456',
          shortTableId: 'abc123',
          url: '/t/abc123def456',
        }),
      },
      waitUntil: (p: Promise<unknown>) => pending.push(p),
    });
    await Promise.all(pending);
    assert.equal(shown.length, 1);
    assert.equal(shown[0].title, 'Your turn — Hex');
    assert.equal(shown[0].opts.tag, 'bgc-table-abc123def456');
    assert.equal(shown[0].opts.data.url, '/t/abc123def456');

    // Clicking focuses an existing matching /t/<tableId> tab
    pending.length = 0;
    let closed = false;
    listeners.notificationclick({
      notification: { close: () => (closed = true), data: { url: '/t/abc123def456' } },
      waitUntil: (p: Promise<unknown>) => pending.push(p),
    });
    await Promise.all(pending);
    assert.equal(closed, true);
    assert.equal(focused, true);
    assert.deepEqual(opened, []);

    // Clicking a table with no open tab opens /t/<tableId>
    pending.length = 0;
    listeners.notificationclick({
      notification: { close: () => {}, data: { url: '/t/other999' } },
      waitUntil: (p: Promise<unknown>) => pending.push(p),
    });
    await Promise.all(pending);
    assert.deepEqual(opened, ['https://host.example/t/other999']);
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
});
