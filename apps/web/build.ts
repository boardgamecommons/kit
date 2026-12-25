// Builds the platform shell into apps/web/dist (served by packages/runtime at the shell origin) and the
// generic game UI into dist/generic-game (served at the sandbox origin for games without a UI of their own).
// Usage: node apps/web/build.ts
import { build, transform, type BuildOptions, type Plugin } from 'esbuild';
import { mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { TOKENS_CSS } from '@boardgamecommons/core';

const here = import.meta.dirname;
const src = join(here, 'src');
const outIdx = process.argv.indexOf('--out');
const dist = outIdx >= 0 && process.argv[outIdx + 1] ? resolve(process.argv[outIdx + 1]) : join(here, 'dist');
const testHooks = process.argv.includes('--test-hooks') || process.env.BGC_TEST_HOOKS === '1';
const common = {
  bundle: true,
  minify: true,
  target: 'es2022',
  legalComments: 'external', // in app.js.LEGAL.txt, which ships beside it
  logLevel: 'warning',
  define: { 'process.env.NODE_ENV': '"production"', __BGC_TEST_HOOKS__: JSON.stringify(testHooks) },
} as const;

// Test files build the shell side by side, so nothing is ever missing or half written: each file is replaced whole, and the folder is never cleared.
for (const dir of ['generic-game', 'voice/screams']) mkdirSync(join(dist, dir), { recursive: true });
function put(path: string, data: string | Uint8Array) {
  const part = `${path}.${process.pid}`;
  writeFileSync(part, data);
  renameSync(part, path);
}
async function bundle(options: BuildOptions) {
  for (const f of (await build({ ...common, ...options, write: false })).outputFiles) put(f.path, f.contents);
}

// What only a finished game needs, the figures and the written rules are files of their own, which the page asks for by name. Splitting the bundle would put React in a third file.
const later: Plugin = {
  name: 'later',
  setup: (b) => b.onResolve({ filter: /^\.\/(story|figure|voice|rules)-kit\.ts$/ }, ({ path }) => ({ path: `/${path.slice(2, -3)}.js`, external: true })),
};
await bundle({ entryPoints: { app: join(src, 'main.tsx') }, outdir: dist, format: 'esm', jsx: 'automatic', plugins: [later] });
await bundle({ entryPoints: { 'story-kit': join(src, 'story-kit.ts'), 'figure-kit': join(src, 'figure-kit.ts'), 'rules-kit': join(src, 'rules-kit.ts') }, outdir: dist, format: 'esm' });
// Voice notes are React too, so their file borrows the page's own copy (main.tsx).
const borrowed: Plugin = {
  name: 'borrowed',
  setup: (b) => {
    b.onResolve({ filter: /^react(\/jsx-runtime)?$/ }, ({ path }) => ({ path, namespace: 'borrowed' }));
    b.onLoad({ filter: /.*/, namespace: 'borrowed' }, ({ path }) => ({ contents: `module.exports = globalThis.bgcPage[${JSON.stringify(path)}];` }));
  },
};
await bundle({ entryPoints: { 'voice-kit': join(src, 'voice-kit.ts') }, outdir: dist, format: 'esm', jsx: 'automatic', plugins: [later, borrowed] });
// Character voices run in a worker of their own. A page asks for it by address, and only once the player has turned them on.
await bundle({ entryPoints: [join(src, 'voice/worker.ts')], outfile: join(dist, 'voice/worker.js'), format: 'esm' });
// What a voice note plays where a word was refused, two for each figure.
const screams = join(here, 'voice/screams');
for (const f of readdirSync(screams)) put(join(dist, 'voice/screams', f), readFileSync(join(screams, f)));
const css = await transform(TOKENS_CSS + readFileSync(join(src, 'app.css'), 'utf8'), { loader: 'css', minify: true });
put(join(dist, 'app.css'), css.code);
put(
  join(dist, 'icon.svg'),
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#141311"/><rect x="8" y="8" width="48" height="48" rx="10" fill="none" stroke="#e8c468" stroke-width="3"/><circle cx="32" cy="32" r="11" fill="#e8c468"/></svg>',
);
put(
  join(dist, 'manifest.webmanifest'),
  `${JSON.stringify({
    name: 'Board Game Commons',
    short_name: 'Board Game Commons',
    start_url: '/queue',
    display: 'standalone',
    display_override: ['window-controls-overlay'],
    background_color: '#141311',
    theme_color: '#141311',
    icons: [{ src: '/icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any maskable' }],
  }, null, 2)}\n`,
);
put(
  join(dist, 'sw.js'),
  `// Board Game Commons standalone shell service worker: handles Web Push turn & low-time alerts.
self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

function parsePushPayload(event) {
  try {
    const raw = event.data ? event.data.json() : null;
    if (raw && typeof raw === 'object') return raw;
  } catch {}
  return {};
}

function safeTableUrl(rawUrl, tableId) {
  if (typeof rawUrl === 'string' && /^\\/t\\/[A-Za-z0-9_-]+$/.test(rawUrl)) return rawUrl;
  if (typeof tableId === 'string' && /^[A-Za-z0-9_-]+$/.test(tableId)) return '/t/' + tableId;
  return '/queue';
}

self.addEventListener('push', (event) => {
  const data = parsePushPayload(event);
  const kind = ['low-time', 'test', 'seated', 'started'].includes(data.kind) ? data.kind : 'turn';
  const gameName = typeof data.gameName === 'string' && data.gameName.trim() ? data.gameName.trim() : 'Board Game Commons';
  const tableId = typeof data.tableId === 'string' ? data.tableId.trim() : '';
  const shortId = typeof data.shortTableId === 'string' && data.shortTableId.trim()
    ? data.shortTableId.trim()
    : (tableId ? tableId.slice(0, 6) : '');
  const url = safeTableUrl(data.url, tableId);
  const tag = kind === 'test'
    ? 'bgc-test-' + (tableId || 'device')
    : tableId
      ? 'bgc-table-' + tableId
      : 'bgc-turn';
  let title = 'Your turn — ' + gameName;
  let body = shortId ? 'It is your turn at table ' + shortId + '.' : 'It is your turn.';
  if (kind === 'low-time') {
    const rem = typeof data.remainingText === 'string' && data.remainingText.trim() ? data.remainingText.trim() : '';
    title = 'Time running low — ' + gameName;
    body = rem
      ? rem + ' left at table ' + (shortId || 'your table') + '.'
      : 'Your turn clock is running low at table ' + (shortId || 'your table') + '.';
  } else if (kind === 'seated') {
    title = 'Someone sat down — ' + gameName;
    body = 'A player joined you at table ' + (shortId || 'your table') + '.';
  } else if (kind === 'started') {
    title = 'Your game has started — ' + gameName;
    body = 'Everyone is at table ' + (shortId || 'your table') + '.';
  } else if (kind === 'test') {
    title = 'Test alert — ' + gameName;
    body = shortId ? 'Browser push alerts are active for table ' + shortId + '.' : 'Browser push alerts are active on this device.';
  }
  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      tag,
      renotify: true,
      icon: '/icon.svg',
      data: { url },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const rawUrl = event.notification && event.notification.data ? event.notification.data.url : '';
  const targetPath = typeof rawUrl === 'string' && rawUrl.startsWith('/') ? rawUrl : '/queue';
  const targetUrl = new URL(targetPath, self.location.origin).href;
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        try {
          const clientUrl = new URL(client.url);
          if (clientUrl.origin === self.location.origin && clientUrl.pathname === targetPath) {
            if (typeof client.focus === 'function') return client.focus();
          }
        } catch {}
      }
      if (typeof self.clients.openWindow === 'function') return self.clients.openWindow(targetUrl);
    }),
  );
});
`,
);
put(
  join(dist, 'index.html'),
  '<!doctype html><html lang="en-AU"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover,interactive-widget=resizes-content">' +
    '<meta name="theme-color" content="#141311"><title>Board Game Commons</title><link rel="manifest" href="/manifest.webmanifest"><link rel="icon" type="image/svg+xml" href="/icon.svg"><link rel="stylesheet" href="/app.css"><script type="module" src="/app.js"></script></head>' +
    '<body><div id="root"></div>', // the closing tags are optional, and this page has a byte budget
);

// The frame CSP allows scripts only from the sandbox origin, so the script is a file next to the page.
await bundle({ entryPoints: [join(src, 'generic-game/main.ts')], outfile: join(dist, 'generic-game/main.js'), format: 'iife' });
put(
  join(dist, 'generic-game/index.html'),
  '<!doctype html><html lang="en-AU"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">' +
    '<title>Game board</title><script src="main.js" defer></script></head><body><main id="game"><p>Loading the game…</p></main></body></html>',
);
console.log(`built ${dist}`);
