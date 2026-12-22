// Browser tests for Home open public tables, Landing open tables + visibility toggle, and full-table recovery.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type IncomingMessage } from 'node:http';
import { tmpdir } from 'node:os';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { browser } from '../../../checks/lib.ts';

const distDir = mkdtempSync(join(tmpdir(), 'bgc-shell-pub-'));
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

async function readBody(req: IncomingMessage): Promise<any> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
  const raw = Buffer.concat(chunks).toString('utf8');
  return raw ? JSON.parse(raw) : {};
}

async function withMockShell(
  api: (req: IncomingMessage, url: URL, body: any) => Promise<{ status: number; body: unknown }> | { status: number; body: unknown },
  fn: (baseUrl: string) => Promise<void>,
) {
  const assets = loadDist();
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (url.pathname === '/api/v1/qr') {
      res.writeHead(200, { 'content-type': 'image/png' });
      res.end(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64'));
      return;
    }
    if (url.pathname.startsWith('/api/v1/')) {
      const body = req.method === 'POST' ? await readBody(req) : undefined;
      const out = await api(req, url, body);
      res.writeHead(out.status, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(out.body));
      return;
    }
    const asset = assets[url.pathname] ?? assets['/index.html'];
    res.writeHead(200, { 'content-type': asset.type });
    res.end(asset.body);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address() as AddressInfo;
  try {
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
  }
}

test('Home lists open public tables and Landing shows open tables plus visibility toggle only for cleared games', async () => {
  const createdRequests: any[] = [];
  await withMockShell(
    (req, url, body) => {
      if (req.method === 'GET' && url.pathname === '/api/v1/tables' && url.searchParams.get('visibility') === 'public') {
        return {
          status: 200,
          body: {
            tables: [
              {
                tableId: 'pub-hearts-1',
                gameId: 'hearts',
                gameName: 'Hearts',
                seats: 4,
                humanSeatsTaken: 2,
                botCount: 0,
                openHumanSeats: 2,
                hostNickname: 'Maya',
                turnSeconds: 60,
                created: Date.now(),
                joinUrl: '/t/pub-hearts-1',
              },
            ],
          },
        };
      }
      if (req.method === 'GET' && url.pathname === '/api/v1/links/link-hearts') {
        return {
          status: 200,
          body: {
            gameId: 'hearts',
            name: 'Hearts',
            versionId: 'hearts@1.0.0+abc',
            minSeats: 4,
            maxSeats: 4,
            publicListed: true,
            openTables: [
              {
                tableId: 'pub-hearts-1',
                gameId: 'hearts',
                gameName: 'Hearts',
                seats: 4,
                humanSeatsTaken: 2,
                botCount: 0,
                openHumanSeats: 2,
                hostNickname: 'Maya',
                turnSeconds: 60,
                created: Date.now(),
                joinUrl: '/t/pub-hearts-1',
                visibility: 'public',
              },
            ],
          },
        };
      }
      if (req.method === 'GET' && url.pathname === '/api/v1/links/link-proto') {
        return {
          status: 200,
          body: {
            gameId: 'proto',
            name: 'Unlisted Proto',
            versionId: 'proto@1.0.0+abc',
            minSeats: 2,
            maxSeats: 4,
            publicListed: false,
            openTables: [],
          },
        };
      }
      if (req.method === 'POST' && url.pathname === '/api/v1/tables') {
        createdRequests.push(body);
        return { status: 200, body: { tableId: 'new-pub-tbl', joinUrl: '/t/new-pub-tbl', visibility: body.visibility } };
      }
      if (req.method === 'POST' && url.pathname === '/api/v1/tables/new-pub-tbl/join') {
        return { status: 200, body: { seat: 's0', token: 'tok-host', gameName: 'Hearts' } };
      }
      if (req.method === 'GET' && url.pathname === '/api/v1/tables/full-tbl') {
        return {
          status: 200,
          body: {
            tableId: 'full-tbl',
            versionId: 'hearts@1.0.0+abc',
            gameName: 'Hearts',
            ended: false,
            ranked: false,
            visibility: 'public',
            seats: [
              { seat: 's0', bot: false, nickname: 'A' },
              { seat: 's1', bot: false, nickname: 'B' },
            ],
            linkToken: 'link-hearts',
            turnSeconds: 60,
            rematchTableId: null,
            openTableId: 'pub-hearts-1',
            frameUrl: '/frame',
            revoked: null,
          },
        };
      }
      return { status: 404, body: { error: 'Not found' } };
    },
    async (baseUrl) => {
      const b = await browser();
      try {
        const page = await b.newPage();

        // 1. Home renders open public tables with direct join link.
        await page.goto(`${baseUrl}/`, { waitUntil: 'networkidle' });
        const row = page.getByTestId('public-table-pub-hearts-1');
        await row.waitFor({ state: 'visible' });
        assert.match(await row.innerText(), /Hearts/);
        assert.match(await row.innerText(), /Hosted by Maya/);
        assert.equal(await row.locator('a[href="/t/pub-hearts-1"]').count(), 1);

        // 2. Landing for cleared game lists open tables above form and shows public visibility toggle.
        await page.goto(`${baseUrl}/g/link-hearts`, { waitUntil: 'networkidle' });
        await page.getByTestId('landing-open-tables').waitFor({ state: 'visible' });
        await page.getByTestId('visibility-toggle').waitFor({ state: 'visible' });
        await page.getByTestId('visibility-public').click();
        await page.fill('#nickname', 'Liam');
        await Promise.all([
          page.waitForURL(/\/t\/new-pub-tbl$/),
          page.locator('button[type="submit"], form button.primary').click(),
        ]);
        assert.equal(createdRequests.length, 1);
        assert.equal(createdRequests[0].visibility, 'public');

        // 3. Landing for unlisted third-party game hides visibility toggle and open tables section.
        await page.goto(`${baseUrl}/g/link-proto`, { waitUntil: 'networkidle' });
        await page.getByTestId('landing-helper').waitFor({ state: 'visible' });
        assert.equal(await page.getByTestId('visibility-toggle').count(), 0);
        assert.equal(await page.getByTestId('landing-open-tables').count(), 0);

        // 4. Full table recovery shows Watch live and Join another open table.
        await page.goto(`${baseUrl}/t/full-tbl`, { waitUntil: 'networkidle' });
        await page.getByTestId('table-full').waitFor({ state: 'visible' });
        await page.getByTestId('watch-live').waitFor({ state: 'visible' });
        const joinOther = page.getByTestId('join-open-table');
        await joinOther.waitFor({ state: 'visible' });
        assert.equal(await joinOther.getAttribute('href'), '/t/pub-hearts-1');
      } finally {
        await b.close();
      }
    },
  );
});
