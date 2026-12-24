// The hosted host's API Worker (ticket 58): the same fetch handlers, MatchRoom and catalogue SQL as the Reference
// host, on Cloudflare. A singleton Catalog Durable Object holds the catalogue and answers /api/v1; each table is a
// MatchRoom, reached directly for its WebSocket; bundles live in R2. The shell is this Worker's static assets.
import { DurableObject, WorkerEntrypoint, waitUntil, type DurableObjectState } from 'cloudflare:workers';
import { admit, type GameHost, type OptionRun, type Problem, type SeatId } from '@boardgamecommons/core';
import { HttpError, handleApi } from '@boardgamecommons/runtime/api';
import { catalogOn, type Db } from '@boardgamecommons/runtime/catalog';
import { addressHash, isRateAction, seatVisitor, takeTurn } from '@boardgamecommons/runtime/limits';
import { PLAYER_CALLS, playerCalls, type PlayerCalls } from '@boardgamecommons/runtime/players';
import { REQUEST_HEADER, countsFrom, fault, log, requestId } from '@boardgamecommons/runtime/log';
import { dispatchPushForTable, isRoomAlert, type PushRuntime } from '@boardgamecommons/runtime/push';
import { isReleased } from '@boardgamecommons/runtime/quick-match';
import { sweepBatch } from '@boardgamecommons/runtime/retention';
import { MatchRoom as Room } from '@boardgamecommons/runtime/room';
import { shellSecurityHeaders } from '@boardgamecommons/runtime/security';
import { queue } from './queue.ts';
import { freshRules, rulesSandbox, type Bundles, type RulesSandbox } from './rules.ts';

type Fetcher = { fetch(input: string | Request, init?: RequestInit): Promise<Response> };
type Namespace = { idFromName(name: string): unknown; get(id: unknown): Fetcher };
export interface Env {
  CATALOG: Namespace;
  ROOMS: Namespace;
  BUNDLES: Bundles & { put(key: string, value: Uint8Array): Promise<unknown> };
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
  /** A Worker secret that turns on the chat checker (packages/runtime/src/chat-check.ts). It sends chat to TypeSafe, so it is off without one. */
  CHAT_CHECK_KEY?: string;
  /** A Worker that writes out what is said in a voice note (packages/runtime/src/voice.ts). Tables offer no voice notes without one. */
  TRANSCRIBE?: Fetcher;
}

const DAY = 86_400_000;
const SWEEP_EVERY_MS = 3_600_000;
/** Between batches, so players' calls get their turn. */
const SWEEP_PAUSE_MS = 1000;
/** What one invocation may spend on rules. Cloudflare ends it at 5 minutes of CPU (wrangler.api.jsonc), and the
 * slowest rules take about three times their fuel. */
const INVOCATION_MS = 90_000;
// A room's job shares that out: the action (an undo plays the whole match again), then the bots, then saving and
// sending the result, which must still be possible when the first two have used all of theirs.
const ACTION_MS = 30_000;
const BOTS_MS = 45_000;
const REPORT_MS = 15_000;
/** How long one publish may keep the next waiting. */
const PUBLISH_TURN_MS = 10 * 60_000;

/** A table. Its rules run inside this Worker, not across a service binding: one request may start only 32 Worker
 * invocations, and a turn with bots needs more rules calls than that. */
export class MatchRoom extends Room {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, { ...env, SANDBOX: rulesSandbox(env.BUNDLES) } as unknown as ConstructorParameters<typeof Room>[1]);
  }

  get rules() {
    return this.env.SANDBOX as unknown as RulesSandbox;
  }

  run<T>(job: () => Promise<T>, request?: string): Promise<T> {
    return super.run(() => {
      this.rules.allow(ACTION_MS);
      return job();
    }, request);
  }

  async bots(...args: Parameters<Room['bots']>): ReturnType<Room['bots']> {
    this.rules.allow(BOTS_MS);
    try {
      return await super.bots(...args);
    } finally {
      this.rules.allow(REPORT_MS);
    }
  }
}

/** Cloudflare sets this header itself and overwrites one a client sends. */
const clientAddress = (req: Request) => req.headers.get('cf-connecting-ip');

const catalogOf = (env: Env) => env.CATALOG.get(env.CATALOG.idFromName('catalog'));

export class Catalog extends DurableObject<Env> {
  catalog = catalogOn(sqlDb(this.ctx));
  /** One publish at a time: each holds its files and an engine in memory. A waiting one's body is still unread. */
  publishing = queue(PUBLISH_TURN_MS);

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    void ctx.storage.getAlarm()
      .then((at) => (at === null ? ctx.storage.setAlarm(Date.now() + SWEEP_PAUSE_MS) : undefined))
      .catch((e) => log('sweep-failed', { op: 'schedule', ...fault(e) }));
  }

  protected async room(tableId: string, op: string, body?: unknown, request?: string): Promise<{ status: number; body: any }> {
    const { ROOMS } = this.env;
    const res = await ROOMS.get(ROOMS.idFromName(tableId)).fetch(`http://room/room/${tableId}/${op}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: request ? { [REQUEST_HEADER]: request } : {},
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() };
  }

  /** Deletes a batch of what is past its period (retention.ts). The next sweep is set first, so one that dies is taken up again. */
  async alarm() {
    await this.ctx.storage.setAlarm(Date.now() + SWEEP_EVERY_MS);
    try {
      if (!(await sweepBatch({ catalog: this.catalog, room: (...args) => this.room(...args) }))) await this.ctx.storage.setAlarm(Date.now() + SWEEP_PAUSE_MS);
    } catch (e) {
      log('sweep-failed', fault(e));
    }
  }

  /** A failure leaves here without its own words: Cloudflare logs an exception with its message. */
  async fetch(req: Request): Promise<Response> {
    try {
      return await this.answer(req);
    } catch (e) {
      log('internal-error', { request: req.headers.get(REQUEST_HEADER) ?? undefined, op: 'catalogue', ...fault(e) });
      throw new Error('The catalogue failed.');
    }
  }

  private async answer(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const { catalog, env } = this;
    // Internal routes: only this Worker's own code holds the stub, and the public fetch forwards only /api/v1/.
    if (url.pathname === '/internal/seat') {
      const tableId = url.searchParams.get('table') ?? '';
      const table = catalog.table(tableId);
      const token = url.searchParams.get('token') ?? '';
      const { seat, deviceId: device } = (table && token && catalog.players.holder(tableId, token)) || { seat: null, deviceId: null };
      if (table && token && !seat) catalog.count({ refusedJoins: 1 });
      return Response.json({ exists: Boolean(table), seat, device, visitor: seat ? addressHash(catalog, clientAddress(req)) : null, revoked: table ? catalog.version(table.version_id)?.revoked ?? null : null });
    }
    // From PlayersEntrypoint alone. What fails is thrown, so that the Platform knows nothing was promised.
    if (url.pathname === '/internal/players') {
      const { call, args } = (await req.json()) as { call: keyof PlayerCalls; args: unknown[] };
      if (!PLAYER_CALLS.includes(call)) return Response.json({ error: 'No such call.' }, { status: 404 });
      const calls = playerCalls({ catalog, room: (...a) => this.room(...a) });
      return Response.json(await (calls[call] as (...a: unknown[]) => Promise<unknown>)(...args));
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
      const { tableId, moves, winners, bots, scores, here, released } = body as Record<string, unknown>;
      // A table still waiting for its match has no moves to report, only the seats bots hold.
      const waiting = moves === undefined && winners === undefined && scores === undefined && bots !== undefined;
      const validScores =
        scores === undefined ||
        scores === null ||
        (typeof scores === 'object' &&
          !Array.isArray(scores) &&
          Object.values(scores as Record<string, unknown>).every((v) => typeof v === 'number' && Number.isFinite(v)));
      if (
        typeof tableId !== 'string' ||
        !(waiting || (typeof moves === 'number' && Number.isInteger(moves) && moves >= 0)) ||
        !(waiting || winners === null || (Array.isArray(winners) && winners.every((w) => typeof w === 'string'))) ||
        !(bots === undefined || (Array.isArray(bots) && bots.every((b) => typeof b === 'string' && /^s\d+$/.test(b)))) ||
        !(here === undefined || (typeof here === 'number' && Number.isInteger(here) && here >= 0 && here <= 16)) ||
        !(released === undefined || isReleased(released)) ||
        !validScores
      ) {
        return Response.json({ error: 'Invalid telemetry payload.' }, { status: 400 });
      }
      if (!waiting) catalog.recordMoves(tableId, moves as number, winners as string[] | null, Date.now(), (scores as Record<string, number> | null | undefined) ?? null, here ?? null);
      if (Array.isArray(bots)) catalog.seatsToBots(tableId, bots);
      if (released) catalog.releaseSeats(tableId, released);
      return Response.json({});
    }
    if (url.pathname === '/internal/counts') {
      const counts = req.method === 'POST' ? countsFrom(await req.json().catch(() => null)) : null;
      if (!counts) return Response.json({ error: 'Invalid counts.' }, { status: 400 });
      catalog.count(counts);
      return Response.json({});
    }
    // A chat message or reaction, from the room it was sent in.
    if (url.pathname === '/internal/visit') {
      if (req.method !== 'POST') return Response.json({ error: 'Method not allowed.' }, { status: 405 });
      const { action, tableId, seat, address } = (await req.json().catch(() => null) ?? {}) as Record<string, unknown>;
      if (!isRateAction(action) || typeof tableId !== 'string' || typeof seat !== 'string' || typeof address !== 'string')
        return Response.json({ error: 'Invalid visit payload.' }, { status: 400 });
      return Response.json(takeTurn(catalog, action, { ...seatVisitor(catalog, tableId, seat), address }) ?? {});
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
        !isRoomAlert(kind) ||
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
    const handle = () => handleApi(req, {
      catalog,
      bucket: env.BUNDLES,
      room: (...args) => this.room(...args),
      // Sent as bytes: a string with one character outside Latin-1 doubles in size, past what a call may carry.
      admit: (rules, seats, runs) =>
        (this.ctx as unknown as { exports: { Admission: Admission } }).exports.Admission.admit(new TextEncoder().encode(rules), seats, runs).catch((e: Error) => {
          log('admission-failed', { request: req.headers.get(REQUEST_HEADER) ?? undefined, ...fault(e) });
          throw new HttpError(503, 'The host could not check this version. Try again.');
        }),
      shellUrl: env.SHELL_URL,
      sandboxUrl: env.FRAMES_URL,
      budget: { maxRooms: Number(env.MAX_ROOMS ?? 10_000), maxBundleBytes: 20 * 1024 * 1024 },
      analyticsStaleMs: 7 * DAY,
      // With no ADMIN_SECRET set, nobody is admin: the checks still hold.
      hosted: { adminSecret: env.ADMIN_SECRET ?? '' },
      push: pushRuntime,
      address: clientAddress(req),
    });
    const res = await (url.pathname === '/api/v1/publish' ? this.publishing(handle) : handle());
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
    run(q, ...args) {
      sql.exec(q, ...args);
      return { changes: Number(sql.exec('SELECT changes() AS n').toArray()[0].n) }; // rowsWritten also counts index entries
    },
    transaction: (fn) => ctx.storage.transactionSync(fn),
  };
}

/** Admission (R-7) as an invocation of its own: thousands of rules calls, on a CPU limit apart from the Catalog's.
 * Every call starts clean and gets the 1 s setup budget, as on the Reference host. A version's own faults come back
 * as problems; a call that throws means the host failed. */
export class Admission extends WorkerEntrypoint<Env> {
  async admit(rules: Uint8Array, seats: SeatId[], runs: OptionRun[]): Promise<{ problems: Problem[]; moves: number; matches: number }> {
    const run = freshRules(new TextDecoder().decode(rules));
    let left = INVOCATION_MS;
    let hostFault: Error | undefined;
    const call = async (op: string, args: object): Promise<any> => {
      if (left <= 0) throw new Error(`The game's rules took more than ${INVOCATION_MS / 1000} s to check in all.`);
      const { outcome, ms } = await run(op, JSON.stringify(args), 1000).catch((e) => {
        throw (hostFault = e);
      });
      left -= ms;
      if (!outcome.ok) throw new Error(outcome.message);
      return JSON.parse(outcome.value);
    };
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
    const result = await admit(host, seats, { matches: runs.length, runs }).catch((e: Error) => ({ problems: [{ kind: 'stuck', message: e.message }] as Problem[], moves: 0, matches: 0 }));
    if (hostFault) {
      log('admission-failed', { op: 'rules', ...fault(hostFault) });
      throw new Error('The rules engine failed.'); // the engine's own words stay out of Cloudflare's log
    }
    return result;
  }
}

/** Dedicated service-binding entrypoint for what a MatchRoom tells or asks the Catalog; unreachable via the public fetch handler. */
export class TelemetryEntrypoint extends WorkerEntrypoint<Env> {
  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 });
    if (url.pathname === '/commit') return catalogOf(this.env).fetch(new Request('http://catalog/internal/commit', { method: 'POST', body: req.body }));
    if (url.pathname === '/push') return catalogOf(this.env).fetch(new Request('http://catalog/internal/push', { method: 'POST', body: req.body }));
    if (url.pathname === '/counts') return catalogOf(this.env).fetch(new Request('http://catalog/internal/counts', { method: 'POST', body: req.body }));
    if (url.pathname === '/visit') return catalogOf(this.env).fetch(new Request('http://catalog/internal/visit', { method: 'POST', body: req.body }));
    return new Response('Not found', { status: 404 });
  }
}

/** The only way to name a player (ADR 0009). A platform with accounts binds it; no public path leads here. */
export class PlayersEntrypoint extends WorkerEntrypoint<Env> implements PlayerCalls {
  private async ask<C extends keyof PlayerCalls>(call: C, args: Parameters<PlayerCalls[C]>): Promise<Awaited<ReturnType<PlayerCalls[C]>>> {
    const res = await catalogOf(this.env).fetch('http://catalog/internal/players', { method: 'POST', body: JSON.stringify({ call, args }) });
    if (!res.ok) throw new Error(`The host could not finish ${call}.`);
    return (await res.json()) as Awaited<ReturnType<PlayerCalls[C]>>;
  }
  claimSeats(...args: Parameters<PlayerCalls['claimSeats']>) { return this.ask('claimSeats', args); }
  seatsOf(...args: Parameters<PlayerCalls['seatsOf']>) { return this.ask('seatsOf', args); }
  openSeat(...args: Parameters<PlayerCalls['openSeat']>) { return this.ask('openSeat', args); }
  releaseSeat(...args: Parameters<PlayerCalls['releaseSeat']>) { return this.ask('releaseSeat', args); }
  endDevice(...args: Parameters<PlayerCalls['endDevice']>) { return this.ask('endDevice', args); }
  forgetPlayer(...args: Parameters<PlayerCalls['forgetPlayer']>) { return this.ask('forgetPlayer', args); }
  endPasskey(...args: Parameters<PlayerCalls['endPasskey']>) { return this.ask('endPasskey', args); }
  endedIds(...args: Parameters<PlayerCalls['endedIds']>) { return this.ask('endedIds', args); }
  linkedPlayers(...args: Parameters<PlayerCalls['linkedPlayers']>) { return this.ask('linkedPlayers', args); }
  endAllDevices() { return this.ask('endAllDevices', []); }
}

async function openSocket(req: Request, env: Env, tableId: string, request: string): Promise<Response> {
  if (req.headers.get('upgrade') !== 'websocket') return new Response('Expected a WebSocket upgrade.', { status: 426 });
  const { searchParams } = new URL(req.url);
  const token = searchParams.get('token') ?? '';
  const q = new URLSearchParams({ table: tableId, token });
  const address = clientAddress(req);
  const { exists, seat, device, visitor, revoked } = (await (await catalogOf(env).fetch(`http://catalog/internal/seat?${q}`, { headers: address ? { 'cf-connecting-ip': address } : {} })).json()) as { exists: boolean; seat: string | null; device: string | null; visitor: string | null; revoked: string | null };
  const refusal = !exists ? 404 : token && !seat ? 403 : revoked ? 410 : null;
  if (refusal) {
    log('socket-refused', { request, table: exists ? tableId : undefined, status: refusal });
    return new Response({ 404: 'Not Found', 403: 'Forbidden', 410: 'Gone' }[refusal], { status: refusal });
  }
  const headers = new Headers(req.headers);
  headers.set(REQUEST_HEADER, request);
  headers.delete('x-bgc-seat');
  headers.delete('x-bgc-device');
  headers.delete('x-bgc-visitor');
  if (seat) headers.set('x-bgc-seat', seat);
  if (device) headers.set('x-bgc-device', device);
  if (visitor) headers.set('x-bgc-visitor', visitor);
  const room = env.ROOMS.get(env.ROOMS.idFromName(tableId));
  const opened = await room.fetch(new Request(`http://room/room/${tableId}/ws`, { headers }));
  // The token may have been ended after it was checked and before the room had the connection to close.
  if (seat && opened.status === 101) {
    waitUntil((async () => {
      const now = (await (await catalogOf(env).fetch(`http://catalog/internal/seat?${q}`)).json()) as { seat: string | null; device: string | null };
      if (now.seat !== seat || now.device !== device) await room.fetch(new Request(`http://room/room/${tableId}/disconnect`, { method: 'POST', body: JSON.stringify({ seat, device: '' }) }));
    })().catch((e) => log('browser-not-closed', { request, table: tableId, ...fault(e) })));
  }
  return opened;
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    const request = requestId(req.headers);
    // No WebSocket proxy when hosted: the upgrade goes straight to the table's MatchRoom with the seat its token proves (or none for spectators).
    const ws = url.pathname.match(/^\/api\/v1\/tables\/([0-9a-f]{32})\/ws$/);
    if (ws || url.pathname.startsWith('/api/v1/')) {
      try {
        if (ws) return await openSocket(req, env, ws[1], request);
        const headers = new Headers(req.headers);
        headers.set(REQUEST_HEADER, request);
        return await catalogOf(env).fetch(new Request(req, { headers }));
      } catch (e) {
        log('catalogue-unreachable', { request, ...(ws ? { op: 'ws' } : {}), ...fault(e) });
        return Response.json({ error: 'The host could not be reached. Please try again shortly.' }, { status: 503, headers: { [REQUEST_HEADER]: request, 'cache-control': 'no-store' } });
      }
    }
    const asset = await env.ASSETS.fetch(req);
    const headers = new Headers(asset.headers);
    for (const [k, v] of Object.entries(shellSecurityHeaders(env.FRAMES_URL))) headers.set(k, v);
    return new Response(asset.body, { status: asset.status, statusText: asset.statusText, headers });
  },
};
