// Browser tests for progressive /queue streaming, seat pruning, and /t/:id recovery controls.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type IncomingMessage } from 'node:http';
import { tmpdir } from 'node:os';
import type { AddressInfo } from 'node:net';
import type { Duplex } from 'node:stream';
import { join } from 'node:path';
import { browser } from '../../../checks/lib.ts';

// A build of its own: apps/web/dist belongs to the tests that need the shell's test hooks.
const distDir = mkdtempSync(join(tmpdir(), 'bgc-shell-'));
after(() => rmSync(distDir, { recursive: true, force: true }));

let distAssets: Record<string, { body: Buffer; type: string }> | null = null;

function loadDist() {
  if (!distAssets) {
    const res = spawnSync(process.execPath, [join(import.meta.dirname, '..', 'build.ts'), '--out', distDir], { encoding: 'utf8' });
    if (res.status !== 0) throw new Error(`build failed: ${res.stderr || res.stdout}`);
    distAssets = {
      '/app.js': { body: readFileSync(join(distDir, 'app.js')), type: 'application/javascript; charset=utf-8' },
      '/app.css': { body: readFileSync(join(distDir, 'app.css')), type: 'text/css; charset=utf-8' },
      '/icon.svg': { body: readFileSync(join(distDir, 'icon.svg')), type: 'image/svg+xml' },
      '/manifest.webmanifest': { body: readFileSync(join(distDir, 'manifest.webmanifest')), type: 'application/manifest+json' },
      '/index.html': { body: readFileSync(join(distDir, 'index.html')), type: 'text/html; charset=utf-8' },
    };
  }
  return distAssets;
}

/** Encode a single unmasked server->client RFC6455 text frame. */
function wsTextFrame(text: string): Buffer {
  const payload = Buffer.from(text, 'utf8');
  if (payload.length < 126) return Buffer.concat([Buffer.from([0x81, payload.length]), payload]);
  const header = Buffer.alloc(4);
  header[0] = 0x81;
  header[1] = 126;
  header.writeUInt16BE(payload.length, 2);
  return Buffer.concat([header, payload]);
}

function upgradeWs(req: IncomingMessage, socket: Duplex) {
  const key = req.headers['sec-websocket-key'];
  if (!key) {
    socket.destroy();
    return null;
  }
  const accept = createHash('sha1').update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
  socket.write(
    `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`,
  );
  return {
    send(obj: unknown) {
      if (!socket.destroyed) socket.write(wsTextFrame(JSON.stringify(obj)));
    },
    close() {
      if (!socket.destroyed) socket.end(Buffer.from([0x88, 0x00]));
    },
  };
}

function makeFrame(overrides: Record<string, unknown> = {}) {
  return {
    seq: 1,
    version: 'harbour-watch@1.0.0+abc',
    seat: 's0',
    seats: ['s0', 's1'],
    bots: [],
    activeSeats: ['s0'],
    view: {},
    legalMoves: [{ kind: 'pass' }],
    log: [],
    canUndo: false,
    outcome: null,
    ...overrides,
  };
}

async function withMockShellServer(
  handlers: {
    api?: (req: IncomingMessage, url: URL) => Promise<{ status: number; body: unknown }> | { status: number; body: unknown };
    ws?: (url: URL, ws: NonNullable<ReturnType<typeof upgradeWs>>, socket: Duplex) => void;
  },
  fn: (baseUrl: string) => Promise<void>,
) {
  const assets = loadDist();
  const sockets = new Set<Duplex>();
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (url.pathname === '/api/v1/qr') {
      // Minimal 1x1 PNG
      res.writeHead(200, { 'content-type': 'image/png' });
      res.end(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64'));
      return;
    }
    if (url.pathname.startsWith('/api/v1/')) {
      const result = handlers.api ? await handlers.api(req, url) : { status: 404, body: { error: 'Not found' } };
      res.writeHead(result.status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(result.body));
      return;
    }
    if (url.pathname === '/mock-frame.html') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><html><body><p>Mock game</p></body></html>');
      return;
    }
    const asset = assets[url.pathname] ?? assets['/index.html'];
    res.writeHead(200, { 'content-type': asset.type });
    res.end(asset.body);
  });

  server.on('upgrade', (req, socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const ws = upgradeWs(req, socket);
    if (ws && handlers.ws) handlers.ws(url, ws, socket);
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  try {
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    for (const s of sockets) s.destroy();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

test('progressive /queue streams healthy tables before 3s timeout, prunes 404s, and supports Retry and Dismiss', async () => {
  let unreachableAttempts = 0;
  await withMockShellServer(
    {
      api: (_req, url) => {
        if (url.pathname === '/api/v1/tables/missing404') return { status: 404, body: { error: 'No such table.' } };
        return { status: 500, body: { error: 'Server error' } };
      },
      ws: (url, ws) => {
        if (url.pathname.includes('/tables/live1/')) {
          ws.send({ t: 'frame', frame: makeFrame({ version: 'harbour-watch@1.0.0+a', activeSeats: ['s0'] }) });
        } else if (url.pathname.includes('/tables/live2/')) {
          ws.send({ t: 'frame', frame: makeFrame({ version: 'lantern-drift@1.0.0+b', activeSeats: ['s1'] }) });
        } else if (url.pathname.includes('/tables/done1/')) {
          ws.send({ t: 'frame', frame: makeFrame({ version: 'cairn@1.0.0+c', activeSeats: [], outcome: { winners: ['s0'] } }) });
        } else if (url.pathname.includes('/tables/missing404/')) {
          ws.close();
        } else if (url.pathname.includes('/tables/dead1/')) {
          unreachableAttempts += 1;
          // First attempt hangs (never responds) so 3s timeout triggers; second attempt recovers on Retry.
          if (unreachableAttempts >= 2) {
            ws.send({ t: 'frame', frame: makeFrame({ version: 'harbour-watch@1.0.0+d', activeSeats: ['s0'] }) });
          }
        }
      },
    },
    async (baseUrl) => {
      const b = await browser();
      try {
        const ctx = await b.newContext();
        const page = await ctx.newPage();
        await page.addInitScript(() => {
          if (!localStorage.getItem('bgc:seats')) {
            localStorage.setItem(
              'bgc:seats',
              JSON.stringify({
                dead1: { token: 't-dead', nickname: 'Alice' },
                live1: { token: 't-live1', nickname: 'Alice' },
                live2: { token: 't-live2', nickname: 'Alice' },
                done1: { token: 't-done1', nickname: 'Alice' },
                missing404: { token: 't-404', nickname: 'Alice' },
              }),
            );
          }
        });

        const started = Date.now();
        await page.goto(`${baseUrl}/queue`);

        // Healthy tables appear quickly without waiting for the 3s dead socket timeout.
        await page.locator('[data-testid=queue-item][data-table-id="live1"][data-your-turn="true"]').waitFor({ timeout: 1500 });
        await page.locator('[data-testid=queue-item][data-table-id="live2"]').getByText('Waiting for others').waitFor({ timeout: 1500 });
        const healthyMs = Date.now() - started;
        assert.ok(healthyMs < 2000, `healthy tables appeared in ${healthyMs}ms (< 2000ms)`);

        // 404 table auto-pruned from DOM and localStorage.
        await page.waitForFunction(() => !document.querySelector('[data-table-id="missing404"]'));
        const afterPrune = await page.evaluate(() => JSON.parse(localStorage.getItem('bgc:seats') ?? '{}'));
        assert.equal('missing404' in afterPrune, false, '404 table pruned from localStorage');

        // Unreachable row settles within 3s (+ small overhead) with Retry and Dismiss buttons.
        const deadRow = page.locator('li.queue-row', { has: page.locator('[data-table-id="dead1"]') });
        await deadRow.getByText('Could not reach this table').waitFor({ timeout: 4500 });
        const deadMs = Date.now() - started;
        assert.ok(deadMs < 4500, `dead table settled in ${deadMs}ms (well under 10s)`);
        await deadRow.getByRole('button', { name: /Retry/i }).click();
        await page.locator('[data-testid=queue-item][data-table-id="dead1"][data-your-turn="true"]').waitFor({ timeout: 2000 });

        // Dismiss removes row immediately from DOM and localStorage.
        const doneRow = page.locator('li.queue-row', { has: page.locator('[data-table-id="done1"]') });
        await doneRow.getByRole('button', { name: /Dismiss/i }).click();
        assert.equal(await page.locator('[data-table-id="done1"]').count(), 0);
        const afterDismiss = await page.evaluate(() => JSON.parse(localStorage.getItem('bgc:seats') ?? '{}'));
        assert.equal('done1' in afterDismiss, false, 'dismissed table removed from localStorage');
        await ctx.close();
      } finally {
        await b.close();
      }
    },
  );
});

test('failed GET /tables/:id shows recovery card with working Retry and /queue link', async () => {
  let failInfo = true;
  await withMockShellServer(
    {
      api: (_req, url) => {
        if (url.pathname === '/api/v1/tables/fail1') {
          if (failInfo) return { status: 503, body: { error: 'Temporary outage.' } };
          return {
            status: 200,
            body: {
              tableId: 'fail1',
              versionId: 'hex@1.0.0+a',
              linkToken: 'lnk1',
              frameUrl: `${url.origin}/mock-frame.html`,
              turnSeconds: null,
              seats: [{ seat: 's0', bot: false, nickname: 'Alice' }, { seat: 's1', bot: true, nickname: null }],
            },
          };
        }
        return { status: 404, body: { error: 'Not found' } };
      },
      ws: (_url, ws) => {
        ws.close();
      },
    },
    async (baseUrl) => {
      const b = await browser();
      try {
        const ctx = await b.newContext();
        const page = await ctx.newPage();
        await page.addInitScript(() => {
          localStorage.setItem('bgc:seats', JSON.stringify({ fail1: { token: 't1', nickname: 'Alice' } }));
        });
        await page.goto(`${baseUrl}/t/fail1`);

        const errCard = page.locator('[data-testid=table-load-error]');
        await errCard.waitFor();
        assert.match((await errCard.textContent()) ?? '', /Temporary outage/);
        assert.equal(await errCard.getByRole('link', { name: /Your turn queue/i }).getAttribute('href'), '/queue');
        assert.doesNotMatch((await page.locator('[data-testid=seated]').textContent()) ?? '', /Connecting…/);

        failInfo = false;
        await errCard.getByRole('button', { name: /Retry/i }).click();
        await page.locator('[data-testid=game-frame]').waitFor();
        assert.equal(await errCard.count(), 0);
        await ctx.close();
      } finally {
        await b.close();
      }
    },
  );
});

test('floating .live .msg alerts dismiss on click or Escape, Rematch guards double-clicks with co-player banner, and Invite handles clipboard errors', async () => {
  let postRematchCalls = 0;
  const fin1Sockets: NonNullable<ReturnType<typeof upgradeWs>>[] = [];
  await withMockShellServer(
    {
      api: async (req, url) => {
        if (req.method === 'GET' && url.pathname === '/api/v1/tables/fin1') {
          return {
            status: 200,
            body: {
              tableId: 'fin1',
              versionId: 'hex@1.0.0+a',
              linkToken: 'lnk1',
              frameUrl: `${url.origin}/mock-frame.html`,
              turnSeconds: null,
              rematchTableId: postRematchCalls > 0 ? 'rematch99' : null,
              seats: [{ seat: 's0', bot: false, nickname: 'Alice' }, { seat: 's1', bot: false, nickname: null }],
            },
          };
        }
        if (req.method === 'POST' && url.pathname === '/api/v1/tables/fin1/rematch') {
          postRematchCalls += 1;
          await new Promise((r) => setTimeout(r, 250));
          for (const sock of fin1Sockets) {
            sock.send({ t: 'rematch', tableId: 'rematch99', initiatedBy: 'Alice' });
          }
          return { status: 200, body: { tableId: 'rematch99', joinUrl: `${url.origin}/t/rematch99` } };
        }
        if (req.method === 'POST' && url.pathname === '/api/v1/tables/rematch99/join') {
          return { status: 200, body: { seat: 's0', token: 'tok-rematch99' } };
        }
        if (req.method === 'GET' && url.pathname === '/api/v1/tables/rematch99') {
          return {
            status: 200,
            body: {
              tableId: 'rematch99',
              versionId: 'hex@1.0.0+a',
              linkToken: 'lnk1',
              frameUrl: `${url.origin}/mock-frame.html`,
              turnSeconds: null,
              seats: [{ seat: 's0', bot: false, nickname: 'Alice' }, { seat: 's1', bot: false, nickname: null }],
            },
          };
        }
        return { status: 404, body: { error: 'Not found' } };
      },
      ws: (url, ws) => {
        if (url.pathname.includes('/tables/fin1/')) {
          fin1Sockets.push(ws);
          ws.send({ t: 'frame', frame: makeFrame({ activeSeats: [], outcome: { winners: ['s0'] } }) });
          if (fin1Sockets.length === 1) {
            setTimeout(() => ws.send({ t: 'error', error: 'That move is not legal.' }), 80);
          }
        } else {
          ws.send({ t: 'frame', frame: makeFrame() });
        }
      },
    },
    async (baseUrl) => {
      const b = await browser();
      try {
        const ctx = await b.newContext();
        const page = await ctx.newPage();
        await page.addInitScript(() => {
          localStorage.setItem('bgc:seats', JSON.stringify({ fin1: { token: 't1', nickname: 'Alice' } }));
        });
        await page.goto(`${baseUrl}/t/fin1`);
        await page.locator('[data-testid=game-frame]').waitFor();

        // 1. Alert dismisses via Dismiss button.
        const msg = page.locator('[data-testid=message]');
        await msg.waitFor();
        await msg.getByRole('button', { name: /Dismiss/i }).click();
        assert.equal(await msg.count(), 0, 'alert closed on Dismiss click');

        // 2. Alert dismisses via Escape key.
        fin1Sockets[0]!.send({ t: 'error', error: 'Second notice.' });
        await msg.waitFor();
        // Close drawer first if open so Escape targets the floating alert.
        const drawer = page.locator('#table-drawer');
        if (await drawer.isVisible()) {
          await page.keyboard.press('Escape');
        }
        await page.keyboard.press('Escape');
        assert.equal(await msg.count(), 0, 'alert closed on Escape');

        // 3. Invite clipboard fallback when clipboard.writeText rejects.
        if (!(await drawer.isVisible())) {
          await page.locator('.drawer-toggle').click();
        }
        await page.evaluate(() => {
          Object.defineProperty(navigator, 'clipboard', {
            configurable: true,
            value: { writeText: () => Promise.reject(new DOMException('Denied', 'NotAllowedError')) },
          });
        });
        await page.getByRole('button', { name: 'Copy link' }).click();
        const fallbackInput = page.locator('input.invite-url-input');
        await fallbackInput.waitFor();
        assert.equal(await fallbackInput.inputValue(), `${baseUrl}/t/fin1`);
        await page.getByText(/Clipboard unavailable/i).waitFor();
        // The address is selected just after the field appears, ready to copy by hand.
        await page.waitForFunction((want: string) => {
          const el = document.querySelector<HTMLInputElement>('input.invite-url-input');
          return el?.value.slice(el.selectionStart ?? 0, el.selectionEnd ?? 0) === want;
        }, `${baseUrl}/t/fin1`, { timeout: 5000 });

        // 4. Open a second tab as co-player on fin1, then double-click Rematch on tab 1.
        const coPlayer = await ctx.newPage();
        await coPlayer.goto(`${baseUrl}/t/fin1`);
        await coPlayer.locator('[data-testid=game-frame]').waitFor();

        const rematchBtn = page.locator('[data-testid=rematch]');
        await rematchBtn.waitFor();
        await rematchBtn.evaluate((el: HTMLButtonElement) => {
          el.click();
          el.click();
        });
        assert.equal(await rematchBtn.getAttribute('aria-busy'), 'true');
        assert.equal(await rematchBtn.isDisabled(), true);

        await page.waitForURL(`${baseUrl}/t/rematch99`);
        assert.equal(postRematchCalls, 1, 'double-clicking Rematch sends only one POST /tables/:id/rematch request');

        // Co-player tab displays the rematch banner with a Join rematch button.
        const banner = coPlayer.locator('[data-testid=rematch-banner]');
        await banner.waitFor();
        assert.equal(await banner.locator('[data-testid=rematch-join]').isVisible(), true);

        await ctx.close();
      } finally {
        await b.close();
      }
    },
  );
});

test('/queue protects live rows with inline confirmation and distinguishes bot takeover from creator withdrawal', async () => {
  const leaveCalls: string[] = [];
  await withMockShellServer(
    {
      api: (req, url) => {
        if (req.method === 'POST' && url.pathname.endsWith('/leave')) {
          const tableId = url.pathname.split('/')[4]!;
          leaveCalls.push(tableId);
          return { status: 200, body: { seq: 5, bots: ['s0'] } };
        }
        return { status: 404, body: { error: 'Not found' } };
      },
      ws: (url, ws) => {
        const tableId = url.pathname.split('/')[4];
        if (tableId === 'live1') {
          ws.send({ t: 'frame', frame: makeFrame({ version: 'quarto@1.0.0+a', seat: 's0', activeSeats: ['s0'], turnDeadlineMs: Date.now() + 14 * 60_000, serverNowMs: Date.now() }) });
        } else if (tableId === 'live2') {
          ws.send({ t: 'frame', frame: makeFrame({ version: 'hive@1.0.0+b', seat: 's0', activeSeats: ['s1'] }) });
        } else if (tableId === 'bot1') {
          ws.send({ t: 'revoked', reason: 'Your seat was handed to a bot after timing out.', kind: 'bot_takeover' });
          ws.close();
        } else if (tableId === 'withdrawn1') {
          ws.send({ t: 'revoked', reason: 'Critical bug', kind: 'withdrawn' });
          ws.close();
        }
      },
    },
    async (baseUrl) => {
      const b = await browser();
      try {
        const ctx = await b.newContext({ viewport: { width: 1280, height: 800 } });
        const page = await ctx.newPage();
        await page.addInitScript(() => {
          if (!localStorage.getItem('bgc:seats')) {
            localStorage.setItem(
              'bgc:seats',
              JSON.stringify({
                live1: { token: 't-live1', nickname: 'Alice', game: 'quarto' },
                live2: { token: 't-live2', nickname: 'Alice', game: 'hive' },
                bot1: { token: 't-bot1', nickname: 'Alice', game: 'chess' },
                withdrawn1: { token: 't-withdrawn1', nickname: 'Alice', game: 'catan' },
              }),
            );
          }
        });

        await page.goto(`${baseUrl}/queue`);

        // Verify distinct revocation labels for bot takeover vs creator withdrawal.
        const botRow = page.locator('li.queue-row', { has: page.locator('[data-table-id="bot1"]') });
        await botRow.getByText('Bot took over your seat').waitFor();
        const withdrawnRow = page.locator('li.queue-row', { has: page.locator('[data-table-id="withdrawn1"]') });
        await withdrawnRow.getByText('Withdrawn by its creator').waitFor();

        // Clicking Leave on a live row opens inline confirmation without deleting localStorage.
        const live1Row = page.locator('li.queue-row', { has: page.locator('[data-table-id="live1"]') });
        await live1Row.locator('[data-testid="dismiss-live1"]').waitFor();
        assert.equal((await live1Row.locator('[data-testid="dismiss-live1"]').textContent())?.trim(), 'Leave');
        await live1Row.locator('[data-testid="dismiss-live1"]').click();
        await page.locator('[data-testid="queue-confirm-live1"]').waitFor();
        if (process.env.BGC_QUEUE_SCREENSHOT) {
          await page.screenshot({ path: process.env.BGC_QUEUE_SCREENSHOT });
        }

        const seatsDuringConfirm = await page.evaluate(() => JSON.parse(localStorage.getItem('bgc:seats') ?? '{}'));
        assert.equal('live1' in seatsDuringConfirm, true, 'live1 token must remain in localStorage before confirmation');

        // Cancel closes confirmation strip without deleting seat.
        await page.locator('[data-testid="queue-cancel-live1"]').click();
        assert.equal(await page.locator('[data-testid="queue-confirm-live1"]').count(), 0);

        // Re-open and confirm Leave table (hand to bot): calls POST /leave and removes seat.
        await live1Row.locator('[data-testid="dismiss-live1"]').click();
        await page.locator('[data-testid="queue-leave-live1"]').click();
        await page.waitForFunction(() => !document.querySelector('[data-table-id="live1"]'));
        assert.deepEqual(leaveCalls, ['live1']);
        const afterLeave = await page.evaluate(() => JSON.parse(localStorage.getItem('bgc:seats') ?? '{}'));
        assert.equal('live1' in afterLeave, false);

        // Remove from device only deletes localStorage without calling POST /leave.
        const live2Row = page.locator('li.queue-row', { has: page.locator('[data-table-id="live2"]') });
        await live2Row.locator('[data-testid="dismiss-live2"]').click();
        await page.locator('[data-testid="queue-remove-local-live2"]').click();
        await page.waitForFunction(() => !document.querySelector('[data-table-id="live2"]'));
        assert.deepEqual(leaveCalls, ['live1'], 'Remove from device only must not call POST /leave');
        const afterLocalRemove = await page.evaluate(() => JSON.parse(localStorage.getItem('bgc:seats') ?? '{}'));
        assert.equal('live2' in afterLocalRemove, false);

        // Revoked rows still remove in one click without confirmation.
        await botRow.locator('[data-testid="dismiss-bot1"]').click();
        assert.equal(await page.locator('[data-table-id="bot1"]').count(), 0);
        await withdrawnRow.locator('[data-testid="dismiss-withdrawn1"]').click();
        assert.equal(await page.locator('[data-table-id="withdrawn1"]').count(), 0);

        await ctx.close();
      } finally {
        await b.close();
      }
    },
  );
});

test('spectator rematch banner avoids 400 join errors, hides unread chat badges, and table banner omits Withdrawn prefix on bot takeover', async () => {
  let joinCalls = 0;
  const specSockets: Array<{ send(msg: unknown): void }> = [];
  await withMockShellServer(
    {
      api: (req, url) => {
        if (req.method === 'POST' && url.pathname.endsWith('/join')) {
          joinCalls++;
          return { status: 400, body: { error: 'Choose a nickname to join.' } };
        }
        if (url.pathname === '/api/v1/tables/spec1' || url.pathname === '/api/v1/tables/next1' || url.pathname === '/api/v1/tables/expel1' || url.pathname === '/api/v1/tables/withdraw1') {
          return {
            status: 200,
            body: {
              tableId: url.pathname.split('/').at(-1),
              versionId: 'hex@1.0.0+a',
              linkToken: 'lnk1',
              frameUrl: `${url.origin}/mock-frame.html`,
              turnSeconds: null,
              rematchTableId: url.pathname.endsWith('/spec1') ? 'next1' : null,
              seats: [{ seat: 's0', bot: false, nickname: 'Alice' }, { seat: 's1', bot: false, nickname: null }],
            },
          };
        }
        return { status: 404, body: { error: 'Not found' } };
      },
      ws: (url, ws) => {
        const tableId = url.pathname.split('/')[4];
        if (tableId === 'spec1') {
          specSockets.push(ws);
          ws.send({ t: 'frame', frame: makeFrame({ seat: null, activeSeats: [], outcome: { winners: ['s0'] } }) });
          ws.send({ t: 'rematch', tableId: 'next1', initiatedBy: 'Alice' });
        } else if (tableId === 'next1') {
          ws.send({ t: 'frame', frame: makeFrame({ seat: null, activeSeats: ['s0'], outcome: null }) });
        } else if (tableId === 'expel1') {
          ws.send({ t: 'revoked', reason: 'Your seat was handed to a bot after timing out.', kind: 'bot_takeover' });
          ws.close();
        } else if (tableId === 'withdraw1') {
          ws.send({ t: 'revoked', reason: 'Rule fix needed', kind: 'withdrawn' });
          ws.close();
        }
      },
    },
    async (baseUrl) => {
      const b = await browser();
      try {
        const ctx = await b.newContext({ viewport: { width: 1280, height: 800 } });
        const page = await ctx.newPage();

        // 1. Spectator opens finished table with rematch banner and incoming player chat.
        await page.goto(`${baseUrl}/t/spec1?watch=1`);
        const banner = page.locator('[data-testid=rematch-banner]');
        await banner.waitFor();
        assert.equal(await banner.locator('[data-testid=rematch-join]').count(), 0, 'spectator must not see Join rematch');
        await banner.locator('[data-testid=rematch-watch]').waitFor();
        await banner.locator('[data-testid=rematch-join-nickname]').waitFor();

        // Incoming player chat must not increment spectator unread badges.
        specSockets[0]!.send({ t: 'chat', message: { id: 'c1', seat: 's0', text: 'GG!', ts: Date.now() } });
        await page.waitForTimeout(150);
        assert.equal(await page.locator('[data-testid=chat-unread-badge]').count(), 0, 'no unread badge on Table menu for spectator');
        if (!(await page.locator('#table-drawer').isVisible())) {
          await page.locator('.drawer-toggle').click();
        }
        assert.equal(await page.locator('[data-testid=tab-unread-badge]').count(), 0, 'no unread badge on Chat tab for spectator');
        await page.locator('[data-testid=tab-chat]').click();
        await page.locator('[data-testid=chat-take-seat]').waitFor();
        if (process.env.BGC_SPECTATOR_REMATCH_SCREENSHOT) {
          await page.screenshot({ path: process.env.BGC_SPECTATOR_REMATCH_SCREENSHOT });
        }

        // Clicking Watch rematch navigates to /t/next1?watch=1 in spectator mode without POST /join.
        await banner.locator('[data-testid=rematch-watch]').click();
        await page.waitForURL(`${baseUrl}/t/next1?watch=1`);
        await page.locator('[data-testid=spectating-badge]').waitFor();
        assert.equal(joinCalls, 0, 'Watch rematch must not call POST /tables/:id/join');

        // Clicking Join with nickname navigates to /t/next1 join form without POST /join.
        await page.goto(`${baseUrl}/t/spec1?watch=1`);
        await page.locator('[data-testid=rematch-join-nickname]').click();
        await page.waitForURL(`${baseUrl}/t/next1`);
        await page.locator('input[name=nickname]').waitFor();
        assert.equal(joinCalls, 0, 'Join with nickname must open nickname form without calling POST /join');

        // 2. Expelled player sees timeout reason without "Withdrawn: " prefix.
        await page.addInitScript(() => {
          localStorage.setItem(
            'bgc:seats',
            JSON.stringify({
              expel1: { token: 't-expel', nickname: 'Alice' },
              withdraw1: { token: 't-withdraw', nickname: 'Alice' },
            }),
          );
        });
        await page.goto(`${baseUrl}/t/expel1`);
        await page.locator('.banner', { hasText: 'Your seat was handed to a bot after timing out.' }).waitFor();
        const expelBannerText = (await page.locator('.banner').textContent()) ?? '';
        assert.equal(expelBannerText.includes('Withdrawn:'), false, 'bot takeover banner must not include Withdrawn: prefix');

        // 3. Creator withdrawal still shows "Withdrawn: <reason>".
        await page.goto(`${baseUrl}/t/withdraw1`);
        await page.locator('.banner', { hasText: 'Withdrawn: Rule fix needed' }).waitFor();

        await ctx.close();
      } finally {
        await b.close();
      }
    },
  );
});

