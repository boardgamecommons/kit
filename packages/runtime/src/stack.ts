// The local runtime (ADR 0001 (a), (b), (e), (f)): Miniflare rooms, the Node control plane that serves the
// API and the shell, the rules sandbox pool behind env.SANDBOX, and a second origin for game-frame UIs.
// See packages/runtime/README.md.
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { connect, type AddressInfo, type Socket } from 'node:net';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { Readable } from 'node:stream';
import { admit, type GameHost, type OptionRun, type Pace } from '@boardgamecommons/core';
import type { SandboxPool } from '@boardgamecommons/sandbox';
import { handleApi, type Budget } from './api.ts';
import type { Catalog } from './catalog.ts';
import { holdDataDir, openCatalog } from './catalog-node.ts';
import { HEALTH, HEALTH_RULES } from './health.ts';
import { LOCAL_GAME, localGame } from './local.ts';
import { REQUEST_HEADER, countsFrom, fault, log, requestId, setLogLevel, type LogLevel } from './log.ts';
import { COMPATIBILITY_DATE, bundleStorage, bundleWorker, catalogFile, loadLocalDep, roomStorage } from './miniflare.ts';
import { dispatchPushForTable, isRoomAlert, type PushRuntime } from './push.ts';
import { isReleased, type PaceRules } from './quick-match.ts';
import { keepDaysProblem, setKeepDays, sweepBatch, type KeepDays } from './retention.ts';
import type { Transcriber } from './voice.ts';
import { shellSecurityHeaders, voiceWorkerHeaders } from './security.ts';

export { exportHost, importHost, type HostBackup } from './backup.ts';
export { shellSecurityHeaders };

const here = import.meta.dirname;
// The npm package ships the built shell in shell/; in the workspace it is apps/web/dist.
const packedShell = resolve(here, '../shell');
const webDist = existsSync(packedShell) ? packedShell : resolve(here, '../../../apps/web/dist');
const HOST = '127.0.0.1';
const POOL_SIZE = 4;
const FIRST_SWEEP_MS = 60_000;
const SWEEP_EVERY_MS = 3_600_000;

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8', '.csv': 'text/csv; charset=utf-8', '.wasm': 'application/wasm',
};
const typeOf = (p: string) => TYPES[extname(p).toLowerCase()] ?? 'application/octet-stream';

/** A file under `root`, or null; never a path that escapes it. */
async function fileIn(root: string, rel: string): Promise<string | null> {
  const f = normalize(join(root, rel));
  if (!f.startsWith(root + sep)) return null;
  try {
    return (await stat(f)).isFile() ? f : null;
  } catch {
    return null;
  }
}

async function readOptionalFile(file: string): Promise<Buffer | null> {
  try {
    return await readFile(file);
  } catch (e) {
    const code = (e as NodeJS.ErrnoException | null)?.code;
    if (code === 'ENOENT' || code === 'EISDIR' || code === 'ENOTDIR') return null;
    throw e;
  }
}

const listen = (server: Server, port: number) =>
  new Promise<number>((done, fail) => {
    server.once('error', fail);
    server.listen(port, HOST, () => done((server.address() as AddressInfo).port));
  });

export interface StackOptions {
  dataDir: string;
  budget?: Partial<Budget>;
  /** Quiet time after which an unfinished table counts as abandoned in the analytics (R-6); default 7 days. */
  analyticsStaleMs?: number;
  /** Reads chat in context, through a service outside this host (chat-check.ts). Off unless given: it sends messages there. */
  chatCheck?: { key: string; url?: string };
  /** Writes out what is said in a voice note (voice.ts). Off unless given, and then this host's tables offer no voice notes. */
  transcribe?: Transcriber;
  /** Optional Web Push VAPID config or test transport. */
  push?: PushRuntime;
  /** Minimum turnSeconds before scheduling a 25% pre-timeout warning alarm (default 3600 s). */
  pushWarningMinSeconds?: number;
  /** Changes to the clocks of tables made by "Play with people" (quick-match.ts), for tests. */
  paces?: Partial<Record<Pace, Partial<PaceRules>>>;
  /** Days to keep each kind of player data, where they differ from the defaults (retention.ts). Saved in the data folder. */
  keepDays?: Partial<KeepDays>;
  /** The least serious lines to log. The default, 'warn', keeps a terminal quiet; 'info' adds every request and move. It holds for the whole process. */
  logLevel?: LogLevel;
}

export async function startStack(opts: StackOptions) {
  const { Miniflare, Response: MfResponse } = await loadLocalDep('miniflare', () => import('miniflare'));
  const { build } = await loadLocalDep('esbuild', () => import('esbuild'));
  const { createSandboxPool, SandboxError } = await loadLocalDep('@boardgamecommons/sandbox', () => import('@boardgamecommons/sandbox'));
  const logLevel = opts.logLevel ?? 'warn';
  setLogLevel(logLevel);
  const dataDir = resolve(opts.dataDir);
  mkdirSync(dataDir, { recursive: true });
  // A fresh checkout has no shell build; make one rather than serve the "not built" page.
  if (!existsSync(join(webDist, 'index.html'))) {
    const web = spawnSync(process.execPath, [resolve(webDist, '../build.ts')], { encoding: 'utf8' });
    if (web.status !== 0) throw new Error(`Building the web shell failed: ${web.stderr || web.stdout}`);
  }
  const budget: Budget = { maxRooms: 10_000, maxBundleBytes: 20 * 1024 * 1024, ...opts.budget };
  const analyticsStaleMs = opts.analyticsStaleMs ?? 7 * 86_400_000;
  const ports = { api: 0, sandbox: 0 };
  let urls = { shellUrl: '', sandboxUrl: '' };
  const badDays = opts.keepDays && keepDaysProblem(opts.keepDays);
  if (badDays) throw new Error(badDays);
  let running: { stop(): Promise<void>; sweep(now?: number): Promise<void> } | null = null;

  async function boot() {
    // What is open so far, so that a host that can't start lets go of its folder.
    const open: (() => unknown)[] = [holdDataDir(dataDir)];
    const shut = async () => {
      while (open.length) await open.pop()!();
    };
    try {
      await start(open, shut);
    } catch (e) {
      await shut();
      throw e;
    }
  }

  async function start(open: (() => unknown)[], shut: () => Promise<void>) {
    const key = randomBytes(16).toString('hex');
    const catalog = openCatalog(catalogFile(dataDir));
    open.push(() => catalog.close());
    if (opts.keepDays) setKeepDays(catalog, opts.keepDays);
    const pool: SandboxPool = createSandboxPool({ size: POOL_SIZE });
    open.push(() => pool.close());
    // A slot's first call runs on cold WASM (about 30 ms measured against the 25 ms move cap), so warm them all.
    const warm = 'var s=0;for(var i=0;i<20000;i++)s+=JSON.stringify([i]).length;globalThis.__bgc=function(){return String(s)}';
    await Promise.all(Array.from({ length: POOL_SIZE * 2 }, () => pool.run(warm, 'warm', '{}', { cpuMs: 2000 })));
    const rulesCache = new Map<string, Promise<string | null>>([[HEALTH, Promise.resolve(HEALTH_RULES)]]);
    let bucket: any;
    const mf = new Miniflare({
      modules: true,
      script: await bundleWorker(build, 'index.ts'),
      compatibilityDate: COMPATIBILITY_DATE,
      host: HOST,
      port: 0,
      ...roomStorage(dataDir),
      ...bundleStorage(dataDir),
      bindings: {
        INTERNAL_KEY: key,
        ...(opts.chatCheck ? { CHAT_CHECK_KEY: opts.chatCheck.key, ...(opts.chatCheck.url ? { CHAT_CHECK_URL: opts.chatCheck.url } : {}) } : {}),
        LOG_LEVEL: logLevel,
        ...(opts.pushWarningMinSeconds !== undefined ? { PUSH_WARNING_MIN_SECONDS: String(opts.pushWarningMinSeconds) } : {}),
      },
      serviceBindings: {
        ...(opts.transcribe && {
          async TRANSCRIBE(req: any) {
            try {
              return new MfResponse(JSON.stringify(await opts.transcribe!(new Uint8Array(await req.arrayBuffer()), req.headers.get('content-type'))));
            } catch {
              return new MfResponse(null, { status: 502 }); // the room logs that it failed
            }
          },
        }),
        // The room's GameHost lands here: run one kernel operation on the version's rules in the sandbox.
        async SANDBOX(req: any) {
          const { version, op, args, cpuMs } = await req.json();
          try {
            let rules = rulesCache.get(version);
            if (!rules) {
              rules = bucket.get(`bundle/${version}/rules.js`).then((o: any) => (o ? o.text() : null)) as Promise<string | null>;
              rulesCache.set(version, rules);
              rules.then((text) => text ?? rulesCache.delete(version), () => rulesCache.delete(version));
            }
            const text = await rules;
            if (text === null) return new MfResponse(JSON.stringify({ error: `The rules for ${version} are missing.`, code: 'missing' }), { status: 422 });
            return new MfResponse(JSON.stringify({ value: await pool.run(text, op, args, { cpuMs }) }));
          } catch (e) {
            const message = e instanceof SandboxError ? e.message : `The rules sandbox failed: ${(e as Error).message}`;
            if (!(e instanceof SandboxError)) log('rules-unavailable', { version, op, ...fault(e) });
            return new MfResponse(JSON.stringify({ error: message, code: e instanceof SandboxError ? e.code : 'host' }), { status: 422 });
          }
        },
        // The room reports each commit here (R-6): log length, bot seats, and the winners and optional scores once the match has an outcome. Push alerts come on /push.
        async TELEMETRY(req: any) {
          const pathname = new URL(req.url).pathname;
          if (pathname === '/push') {
            const { tableId, kind, seats, remainingMs } = await req.json();
            if (typeof tableId === 'string' && isRoomAlert(kind) && Array.isArray(seats)) {
              await dispatchPushForTable(catalog, { tableId, kind, seats, remainingMs, runtime: opts.push });
            }
            return new MfResponse('{}');
          }
          if (pathname === '/counts') {
            const counts = countsFrom(await req.json());
            if (counts) catalog.count(counts);
            return new MfResponse('{}');
          }
          const { tableId, moves, winners, bots, scores, here, released } = await req.json();
          if (moves !== undefined) catalog.recordMoves(tableId, moves, winners, Date.now(), scores ?? null, here ?? null); // absent: the match has not started
          if (Array.isArray(bots)) catalog.seatsToBots(tableId, bots);
          if (isReleased(released)) catalog.releaseSeats(tableId, released);
          return new MfResponse('{}');
        },
      },
    });
    open.push(() => mf.dispose());
    const mfUrl = await mf.ready;
    bucket = await mf.getR2Bucket('BUNDLES');

    // Admission (R-7) runs the version's rules in the same sandbox as a room. It judges leaks and determinism, not
    // speed, so every call gets the 1 s setup budget: thousands of calls at 25 ms would fail a push on a busy host.
    // A room still holds each player's move to 25 ms (R-2).
    const admitRules = (rules: string, seats: string[], runs: OptionRun[]) => {
      const call = async (op: string, args: object) => JSON.parse(await pool.run(rules, op, JSON.stringify(args), { cpuMs: 1000, fresh: true }));
      const host: GameHost = {
        setup: (seats, rngSeed, options) => call('setup', { seats, rngSeed, options }),
        apply: (state, seat, move, rngSeed) => call('apply', { state, seat, move, rngSeed }),
        view: (state, seat) => call('view', { state, seat }),
        status: (state) => call('status', { state }),
        bot: (state, seat, rngSeed, difficulty) => call('bot', { state, seat, rngSeed, ...(difficulty ? { difficulty } : {}) }),
        abandon: (state, seat) => call('abandon', { state, seat }),
        secretAudiences: (state) => call('secretAudiences', { state }),
        secrets: (state, seat) => call('secrets', { state, seat }),
      };
      return admit(host, seats, { matches: runs.length, runs });
    };

    const room = async (tableId: string, op: string, body?: unknown, request?: string) => {
      const res = await mf.dispatchFetch(`http://room/room/${tableId}/${op}`, {
        method: body === undefined ? 'GET' : 'POST',
        headers: { 'x-bgc-key': key, ...(request ? { [REQUEST_HEADER]: request } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      return { status: res.status, body: await res.json() };
    };

    const sockets = new Set<Socket>();
    const shell = createServer((req, res) => {
      try {
        if (req.url?.startsWith('/api/v1/')) {
          let request: Request;
          try {
            request = toRequest(req, urls.shellUrl);
          } catch (e) {
            if (e instanceof TypeError) return void res.writeHead(400, { 'content-type': 'text/plain' }).end('Bad request');
            throw e;
          }
          return void handleApi(request, { catalog, bucket, room, admit: admitRules, budget, analyticsStaleMs, push: opts.push, paces: opts.paces, ...urls })
            .then((r) => writeResponse(res, r))
            .catch((e) => (log('internal-error', fault(e)), res.destroy()));
        }
        void serveShell(req, res, catalog, urls.sandboxUrl).catch((e) => {
          log('internal-error', { op: 'shell', ...fault(e) });
          if (!res.headersSent) res.writeHead(500, { ...shellSecurityHeaders(urls.sandboxUrl), 'content-type': 'text/plain' }).end('Internal Server Error');
          else res.destroy();
        });
      } catch (e) {
        log('internal-error', { op: 'shell', ...fault(e) });
        if (!res.headersSent) res.writeHead(500, { ...shellSecurityHeaders(urls.sandboxUrl), 'content-type': 'text/plain' }).end('Internal Server Error');
        else res.destroy();
      }
    });
    shell.on('upgrade', (req: IncomingMessage, socket: Socket, head: Buffer) => {
      sockets.add(socket);
      socket.on('close', () => sockets.delete(socket));
      socket.on('error', () => socket.destroy());
      const refuse = (status: number, text: string) => socket.end(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
      const sent = req.headers[REQUEST_HEADER];
      const request = requestId({ get: () => (typeof sent === 'string' ? sent : null) });
      try {
        const url = parseUrl(req.url, urls.shellUrl);
        if (!url) return refuse(400, 'Bad Request');
        const m = url.pathname.match(/^\/api\/v1\/tables\/([0-9a-f]{32})\/ws$/);
        if (!m) return refuse(404, 'Not Found');
        const table = catalog.table(m[1]);
        if (!table) return refuse(404, 'Not Found');
        const token = url.searchParams.get('token') ?? '';
        const seat = token ? catalog.seatFor(m[1], token) : null;
        const refusal = token && !seat ? 403 : catalog.version(table.version_id)?.revoked ? 410 : null;
        if (refusal) {
          log('socket-refused', { request, table: m[1], status: refusal });
          if (refusal === 403) catalog.count({ refusedJoins: 1 });
          return refuse(refusal, refusal === 403 ? 'Forbidden' : 'Gone');
        }
        // Forward the upgrade to the room's worker as raw bytes, adding the seat the token proved (if any).
        const target = new URL(mfUrl);
        const up = connect(Number(target.port), target.hostname, () => {
          let head1 = `GET /room/${m[1]}/ws HTTP/1.1\r\nHost: ${target.host}\r\nx-bgc-key: ${key}\r\n${REQUEST_HEADER}: ${request}\r\n`;
          if (seat) head1 += `x-bgc-seat: ${seat}\r\n`;
          for (let i = 0; i < req.rawHeaders.length; i += 2) {
            const name = req.rawHeaders[i].toLowerCase();
            if (name !== 'host' && !name.startsWith('x-bgc-')) head1 += `${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}\r\n`;
          }
          up.write(`${head1}\r\n`);
          if (head.length) up.write(head);
          socket.pipe(up).pipe(socket);
        });
        sockets.add(up);
        up.on('close', () => (sockets.delete(up), socket.destroy()));
        up.on('error', () => socket.destroy());
        socket.on('close', () => up.destroy());
      } catch (e) {
        if (e instanceof TypeError || e instanceof URIError) return refuse(400, 'Bad Request');
        log('internal-error', { request, op: 'ws', ...fault(e) });
        refuse(500, 'Internal Server Error');
      }
    });

    const frames = createServer((req, res) =>
      void serveFrame(req, res, catalog, bucket, urls).catch(() => {
        if (!res.headersSent) res.writeHead(500).end();
        else res.destroy();
      })
    );
    open.push(async () => {
      for (const s of sockets) s.destroy();
      for (const server of [shell, frames]) {
        server.closeAllConnections();
        if (server.listening) await new Promise((done) => server.close(done));
      }
    });
    ports.api = await listen(shell, ports.api);
    ports.sandbox = await listen(frames, ports.sandbox);
    urls = { shellUrl: `http://localhost:${ports.api}`, sandboxUrl: `http://${HOST}:${ports.sandbox}` };

    // The hosted host sweeps from its catalogue's alarm; here the control plane keeps the time.
    let stopping = false;
    let sweeping: Promise<void> = Promise.resolve();
    const sweep = (now?: number) => {
      const next = sweeping.then(async () => {
        while (!stopping && !(await sweepBatch({ catalog, room }, now)));
      });
      sweeping = next.catch(() => {});
      return next;
    };
    let timer: NodeJS.Timeout;
    const later = (ms: number) => {
      timer = setTimeout(() => void sweep().catch((e) => log('sweep-failed', fault(e))).then(() => stopping || later(SWEEP_EVERY_MS)), ms);
      timer.unref();
    };
    later(FIRST_SWEEP_MS);
    open.push(() => {
      stopping = true;
      clearTimeout(timer);
      return sweeping;
    });

    running = { stop: shut, sweep };
  }

  await boot();
  return {
    get apiUrl() { return urls.shellUrl; },
    get shellUrl() { return urls.shellUrl; },
    get sandboxUrl() { return urls.sandboxUrl; },
    dataDir,
    /** Deletes what is past its period now, or would be at `now`. It also runs by itself every hour. */
    async sweep(now?: number) {
      await running?.sweep(now);
    },
    /** Stops everything and starts it again on the same ports and storage: every room wakes from SQLite. */
    async restart() {
      await running?.stop();
      running = null;
      await boot();
    },
    async stop() {
      await running?.stop();
      running = null;
    },
  };
}

/** A Node request as a fetch Request, its body streamed, for the handlers both hosts share. */
function toRequest(req: IncomingMessage, base: string): Request {
  const headers = new Headers();
  for (let i = 0; i < req.rawHeaders.length; i += 2) headers.append(req.rawHeaders[i], req.rawHeaders[i + 1]);
  const body = req.method === 'GET' || req.method === 'HEAD' ? undefined : (Readable.toWeb(req) as ReadableStream);
  return new Request(new URL(req.url!, base), { method: req.method, headers, body, duplex: 'half' } as RequestInit);
}

async function writeResponse(res: ServerResponse, r: Response) {
  res.writeHead(r.status, Object.fromEntries(r.headers));
  res.end(Buffer.from(await r.arrayBuffer()));
}

function parseUrl(raw: string | undefined, base?: string): URL | null {
  if (!raw) return null;
  try {
    return base ? new URL(raw, base) : new URL(raw);
  } catch (e) {
    if (e instanceof TypeError) return null;
    throw e;
  }
}

function decodeUri(value: string): string | null {
  try {
    return decodeURIComponent(value);
  } catch (e) {
    if (e instanceof URIError) return null;
    throw e;
  }
}

/** The web shell from apps/web/dist, with SPA routes; a private link that does not exist is a 404. */
async function serveShell(req: IncomingMessage, res: ServerResponse, catalog: Catalog, framesOrigin: string) {
  const nonce = randomBytes(16).toString('base64');
  const url = parseUrl(req.url, 'http://x');
  const path = url ? decodeUri(url.pathname) : null;
  const headers = path === '/voice/worker.js' ? voiceWorkerHeaders() : shellSecurityHeaders(framesOrigin, { scriptNonce: nonce });
  if (path === null) return void res.writeHead(400, { ...headers, 'content-type': 'text/plain' }).end('Bad request');
  const link = path.match(/^\/g\/([^/]+)(?:\/dashboard|\/learn)?\/?$/);
  const spa = path === '/' || path === '/queue' || /^\/t\/[^/]+\/?$/.test(path) || (link && catalog.gameByLink(link[1]));
  if (link && !spa) return void res.writeHead(404, { ...headers, 'content-type': 'text/plain' }).end('That private link does not exist.');
  const file = await fileIn(webDist, spa ? 'index.html' : path.slice(1));
  const body = file ? await readOptionalFile(file) : null;
  if (!file || !body) {
    if (spa) return void res.writeHead(200, { ...headers, 'content-type': 'text/html; charset=utf-8' }).end('<!doctype html><title>Board Game Commons</title><p>The Board Game Commons shell is not built yet: run the apps/web build.</p>');
    return void res.writeHead(404, { ...headers, 'content-type': 'text/plain' }).end('Not found');
  }
  // A table on this device gives its game page the shell's own nonce (apps/web/src/local/page.ts).
  const page = spa ? body.toString('utf8').replaceAll('<script ', `<script nonce="${nonce}" `) : body;
  res.writeHead(200, { ...headers, 'content-type': typeOf(file), 'cache-control': 'no-cache' }).end(page);
}

/** The game-frame origin: a version's ui/ and assets/ from R2, under a CSP that only lets it talk to its parent. */
async function serveFrame(req: IncomingMessage, res: ServerResponse, catalog: Catalog, bucket: any, urls: { shellUrl: string; sandboxUrl: string }) {
  const csp = `default-src 'none'; script-src ${urls.sandboxUrl}; style-src ${urls.sandboxUrl} 'unsafe-inline'; img-src ${urls.sandboxUrl} data:; connect-src 'none'; frame-ancestors ${urls.shellUrl}`;
  // A game's own files are public and immutable. The frame's origin is opaque, so its assets are cross-origin to it,
  // and WebGL draws a cross-origin image only when it was loaded with CORS (PixiJS's Texture.from(img)).
  const headers = { 'content-security-policy': csp, 'x-content-type-options': 'nosniff', 'access-control-allow-origin': '*' };
  const notFound = () => res.writeHead(404, { ...headers, 'content-type': 'text/plain' }).end('Not found');
  const badRequest = () => res.writeHead(400, { ...headers, 'content-type': 'text/plain' }).end('Bad request');
  const url = parseUrl(req.url, 'http://x');
  if (!url) return badRequest();
  const m = url.pathname.match(/^\/bundle\/([^/]+)\/((?:ui|assets)\/.+|local\.json)$/);
  if (!m || req.method !== 'GET') return notFound();
  const versionId = decodeUri(m[1]);
  const rel = decodeUri(m[2]);
  if (versionId === null || rel === null) return badRequest();
  const v = catalog.version(versionId);
  if (!v || rel.split('/').includes('..')) return notFound();
  if (v.revoked) return res.writeHead(410, { ...headers, 'content-type': 'text/plain' }).end('This game version was withdrawn.');
  if (rel === LOCAL_GAME) {
    const game = await localGame(bucket, versionId, v.ui, async () => {
      const f = await fileIn(join(webDist, 'generic-game'), 'index.html');
      return f && (await readFile(f, 'utf8'));
    });
    if (!game) return notFound();
    return void res.writeHead(200, { ...headers, 'content-type': TYPES['.json'], 'cache-control': v.ui ? 'public, max-age=31536000, immutable' : 'no-cache' }).end(JSON.stringify(game));
  }
  let body: Uint8Array | null = null;
  const generic = !v.ui && rel.startsWith('ui/');
  if (generic) {
    // No UI of its own: the shell's generic game UI, which changes with the shell, so it is not cached for good.
    const f = await fileIn(join(webDist, 'generic-game'), rel.slice(3));
    if (f) body = await readOptionalFile(f);
  } else {
    const o = await bucket.get(`bundle/${versionId}/${rel}`);
    if (o) body = new Uint8Array(await o.arrayBuffer());
  }
  if (!body) return notFound();
  res.writeHead(200, { ...headers, 'content-type': typeOf(rel), 'cache-control': generic ? 'no-cache' : 'public, max-age=31536000, immutable' }).end(body);
}
