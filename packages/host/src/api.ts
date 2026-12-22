// The hosted host's API Worker (ticket 58): the same fetch handlers, MatchRoom and catalogue SQL as the Reference
// host, on Cloudflare. A singleton Catalog Durable Object holds the catalogue and answers /api/v1; each table is a
// MatchRoom, reached directly for its WebSocket; bundles live in R2. The shell is this Worker's static assets.
import { DurableObject, WorkerEntrypoint } from 'cloudflare:workers';
import { admit, type GameHost } from '@boardgamecommons/core';
import { handleApi } from '@boardgamecommons/runtime/api';
import { catalogOn, type Db } from '@boardgamecommons/runtime/catalog';
import { dispatchPushForTable, type PushRuntime } from '@boardgamecommons/runtime/push';
import { MatchRoom } from '@boardgamecommons/runtime/room';
import { shellSecurityHeaders } from '@boardgamecommons/runtime/security';

export { MatchRoom };

type Fetcher = { fetch(input: string | Request, init?: RequestInit): Promise<Response> };
type Namespace = { idFromName(name: string): unknown; get(id: unknown): Fetcher };
export interface Env {
  CATALOG: Namespace;
  ROOMS: Namespace;
  BUNDLES: { put(key: string, value: Uint8Array): Promise<unknown> };
  /** Runs one kernel operation on a version's rules: POST /run {version | rules, op, args, cpuMs}. The hosted rules
   * sandbox is spike S-1 on the Phase 0 map; this binding is where it plugs in. */
  SANDBOX: Fetcher;
  ASSETS: Fetcher;
  SHELL_URL: string;
  FRAMES_URL: string;
  /** Most tables this host keeps. */
  MAX_ROOMS?: string;
  /** A Worker secret: issues and withdraws Designer tokens and revokes any version (ticket 63). */
  ADMIN_SECRET?: string;
  /** Optional Web Push VAPID keys; if omitted, the Catalog generates and stores a keypair automatically. */
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY_JWK?: string;
  VAPID_SUBJECT?: string;
}

const DAY = 86_400_000;
const catalogOf = (env: Env) => env.CATALOG.get(env.CATALOG.idFromName('catalog'));

export class Catalog extends DurableObject<Env> {
  catalog = catalogOn(sqlDb(this.ctx));

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const { catalog, env } = this;
    // Internal routes: only this Worker's own code holds the stub, and the public fetch forwards only /api/v1/.
    if (url.pathname === '/internal/seat') {
      const tableId = url.searchParams.get('table') ?? '';
      const table = catalog.table(tableId);
      const token = url.searchParams.get('token') ?? '';
      const seat = table && token ? catalog.seatFor(tableId, token) : null;
      return Response.json({ exists: Boolean(table), seat: seat ?? null, revoked: table ? catalog.version(table.version_id)?.revoked ?? null : null });
    }
    if (url.pathname === '/internal/version') {
      const v = catalog.version(url.searchParams.get('id') ?? '');
      return Response.json(v ? { ui: v.ui, revoked: v.revoked } : null);
    }
    if (url.pathname === '/internal/commit') {
      if (req.method !== 'POST') return Response.json({ error: 'Method not allowed.' }, { status: 405 });
      let body: unknown;
      try {
        body = await req.json();
      } catch {
        return Response.json({ error: 'Invalid JSON.' }, { status: 400 });
      }
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        return Response.json({ error: 'Invalid telemetry payload.' }, { status: 400 });
      }
      const { tableId, moves, winners } = body as Record<string, unknown>;
      if (
        typeof tableId !== 'string' ||
        typeof moves !== 'number' ||
        !Number.isInteger(moves) ||
        moves < 0 ||
        !(winners === null || (Array.isArray(winners) && winners.every((w) => typeof w === 'string')))
      ) {
        return Response.json({ error: 'Invalid telemetry payload.' }, { status: 400 });
      }
      catalog.recordMoves(tableId, moves, winners, Date.now());
      return Response.json({});
    }
    const pushRuntime: PushRuntime = {
      vapid: env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY_JWK
        ? { publicKey: env.VAPID_PUBLIC_KEY, privateKeyJwk: env.VAPID_PRIVATE_KEY_JWK, subject: env.VAPID_SUBJECT }
        : undefined,
      subject: env.VAPID_SUBJECT,
    };
    if (url.pathname === '/internal/push') {
      if (req.method !== 'POST') return Response.json({ error: 'Method not allowed.' }, { status: 405 });
      let body: unknown;
      try {
        body = await req.json();
      } catch {
        return Response.json({ error: 'Invalid JSON.' }, { status: 400 });
      }
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        return Response.json({ error: 'Invalid push payload.' }, { status: 400 });
      }
      const { tableId, kind, seats, remainingMs } = body as Record<string, unknown>;
      if (
        typeof tableId !== 'string' ||
        (kind !== 'turn' && kind !== 'low-time') ||
        !Array.isArray(seats) ||
        !seats.every((s) => typeof s === 'string')
      ) {
        return Response.json({ error: 'Invalid push payload.' }, { status: 400 });
      }
      await dispatchPushForTable(catalog, {
        tableId,
        kind,
        seats,
        remainingMs: typeof remainingMs === 'number' ? remainingMs : undefined,
        runtime: pushRuntime,
      });
      return Response.json({});
    }
    if (url.pathname === '/internal/seat-cleared') {
      if (req.method !== 'POST') return Response.json({ error: 'Method not allowed.' }, { status: 405 });
      let body: unknown;
      try {
        body = await req.json();
      } catch {
        return Response.json({ error: 'Invalid JSON.' }, { status: 400 });
      }
      const { tableId, seat } = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
      if (typeof tableId === 'string' && typeof seat === 'string') {
        catalog.deletePushSubscriptionsForSeat(tableId, seat);
      }
      return Response.json({});
    }
    const res = await handleApi(req, {
      catalog,
      bucket: env.BUNDLES,
      room: async (tableId, op, body) => {
        const res = await env.ROOMS.get(env.ROOMS.idFromName(tableId)).fetch(`http://room/room/${tableId}/${op}`, {
          method: body === undefined ? 'GET' : 'POST',
          body: body === undefined ? undefined : JSON.stringify(body),
        });
        return { status: res.status, body: await res.json() };
      },
      admit: (rules, seats) => admit(sandboxHost(env.SANDBOX, { rules }), seats),
      shellUrl: env.SHELL_URL,
      sandboxUrl: env.FRAMES_URL,
      budget: { maxRooms: Number(env.MAX_ROOMS ?? 10_000), maxBundleBytes: 20 * 1024 * 1024 },
      analyticsStaleMs: 7 * DAY,
      // With no ADMIN_SECRET set, nobody is admin: the checks still hold.
      hosted: { adminSecret: env.ADMIN_SECRET ?? '' },
      push: pushRuntime,
    });
    // A refusal can answer before the body is read. workerd then closes the connection, and the client's next request
    // on it fails, so read what is left first. Cancelling the body closes the connection too.
    if (req.body && !req.bodyUsed) await req.body.pipeTo(new WritableStream());
    return res;
  }
}

/** A Durable Object's SQLite as the catalogue's Db. */
export function sqlDb(ctx: Catalog['ctx']): Db {
  const { sql } = ctx.storage;
  return {
    exec: (q) => void sql.exec(q),
    one: <T>(q: string, ...args: unknown[]) => sql.exec(q, ...args).toArray()[0] as T | undefined,
    all: <T>(q: string, ...args: unknown[]) => sql.exec(q, ...args).toArray() as T[],
    run: (q, ...args) => ({ changes: sql.exec(q, ...args).rowsWritten }),
    transaction: (fn) => ctx.storage.transactionSync(fn),
  };
}

/** Admission's GameHost: every call goes to the sandbox with the rules text, at the 1 s setup budget. */
function sandboxHost(sandbox: Fetcher, from: { rules: string }): GameHost {
  const call = async (op: string, args: object): Promise<any> => {
    const res = await sandbox.fetch('http://sandbox/run', { method: 'POST', body: JSON.stringify({ ...from, op, args: JSON.stringify(args), cpuMs: 1000 }) });
    const body = (await res.json()) as { value?: string; error?: string };
    if (!res.ok) throw new Error(body.error ?? `The rules sandbox answered ${res.status}.`);
    return JSON.parse(body.value!);
  };
  return {
    setup: (seats, rngSeed, options) => call('setup', { seats, rngSeed, options }),
    apply: (state, seat, move, rngSeed) => call('apply', { state, seat, move, rngSeed }),
    view: (state, seat) => call('view', { state, seat }),
    status: (state) => call('status', { state }),
    bot: (state, seat, rngSeed) => call('bot', { state, seat, rngSeed }),
    abandon: (state, seat) => call('abandon', { state, seat }),
    secretAudiences: (state) => call('secretAudiences', { state }),
    secrets: (state, seat) => call('secrets', { state, seat }),
  };
}

/** Dedicated service-binding entrypoint for MatchRoom commit telemetry; unreachable via the public fetch handler. */
export class TelemetryEntrypoint extends WorkerEntrypoint<Env> {
  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 });
    if (url.pathname === '/commit') return catalogOf(this.env).fetch(new Request('http://catalog/internal/commit', { method: 'POST', body: req.body }));
    if (url.pathname === '/push') return catalogOf(this.env).fetch(new Request('http://catalog/internal/push', { method: 'POST', body: req.body }));
    if (url.pathname === '/seat-cleared') return catalogOf(this.env).fetch(new Request('http://catalog/internal/seat-cleared', { method: 'POST', body: req.body }));
    return new Response('Not found', { status: 404 });
  }
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    // No WebSocket proxy when hosted: the upgrade goes straight to the table's MatchRoom with the seat its token proves (or none for spectators).
    const ws = url.pathname.match(/^\/api\/v1\/tables\/([0-9a-f]{32})\/ws$/);
    if (ws) {
      if (req.headers.get('upgrade') !== 'websocket') return new Response('Expected a WebSocket upgrade.', { status: 426 });
      const token = url.searchParams.get('token') ?? '';
      const q = new URLSearchParams({ table: ws[1], token });
      const { exists, seat, revoked } = (await (await catalogOf(env).fetch(`http://catalog/internal/seat?${q}`)).json()) as { exists: boolean; seat: string | null; revoked: string | null };
      if (!exists) return new Response('Not Found', { status: 404 });
      if (token && !seat) return new Response('Forbidden', { status: 403 });
      if (revoked) return new Response('Gone', { status: 410 });
      const headers = new Headers(req.headers);
      headers.delete('x-bgc-seat');
      if (seat) headers.set('x-bgc-seat', seat);
      return env.ROOMS.get(env.ROOMS.idFromName(ws[1])).fetch(new Request(`http://room/room/${ws[1]}/ws`, { headers }));
    }
    if (url.pathname.startsWith('/api/v1/')) return catalogOf(env).fetch(req);
    const asset = await env.ASSETS.fetch(req);
    const headers = new Headers(asset.headers);
    for (const [k, v] of Object.entries(shellSecurityHeaders(env.FRAMES_URL))) headers.set(k, v);
    return new Response(asset.body, { status: asset.status, statusText: asset.statusText, headers });
  },
};
