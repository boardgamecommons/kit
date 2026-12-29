// The control plane's HTTP API (docs/mvp-interfaces.md, "HTTP API"). Rooms are reached through `room()`,
// bundle bytes through `bucket`; everything else is the catalog. The handlers take a fetch `Request` and return a
// `Response`, so the Reference host (Node) and the hosted host (Workers) share them (ticket 58).
import { createHmac, createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { BOT_DIFFICULTIES, HOST_PROTOCOL_VERSIONS, changedOptions, describeProblem, knownOptions, licenceProblem, manifestProblem, optionRuns, optionsProblem, resolveOptions, type BotDifficulty, type ChatMessage, type GameOption, type OptionRun, type OptionValues, type Pace } from '@boardgamecommons/core';
import QRCode from 'qrcode';
import { gameAnalytics } from './analytics.ts';
import { moveFigures, rematchSeats } from '@boardgamecommons/core/room';
import { readBody } from './body.ts';
import { scoreAt, seatLabel, type Catalog, type Table, type TableVisibility } from './catalog.ts';
import { addressHash, rateLimits, rateLimitsProblem, seatVisitor, setRateLimits, takeTurn, type RateAction, type Visitor } from './limits.ts';
import { isRefused } from './filter.ts';
import { checkHealth } from './health.ts';
import { REQUEST_HEADER, fault, log, requestId, type Counts } from './log.ts';
import { HOST_SITS_MS, PACES, isPace, paceOf, type PaceRules, type QuickMatch } from './quick-match.ts';
import { keepDays, keepDaysProblem, lastSweep, setKeepDays } from './retention.ts';
import { MOST_RECORDING, audioType, isTooBig, readNote } from './voice.ts';
import { playerCalls, readTesterId } from './players.ts';
import { MAX_PUSH_SUBSCRIPTIONS_PER_SEAT, dispatchPushForTable, ensureVapidKeys, validatePushSubscription, type PushRuntime } from './push.ts';

/** An admission problem; the seed and move are missing when the sandbox itself failed. */
type Problem = { kind: 'leak' | 'nondeterministic' | 'stuck'; message: string; seed?: number; seq?: number; setup?: string };

export type Budget = { maxRooms: number; maxBundleBytes: number };
export type ApiCtx = {
  catalog: Catalog;
  bucket: { put(key: string, value: Uint8Array): Promise<unknown> };
  /** `request` is the id to send with it, in REQUEST_HEADER. */
  room(tableId: string, op: string, body?: unknown, request?: string): Promise<{ status: number; body: any }>;
  /** Plays the rules through admission (R-7) in the sandbox; any problem refuses the version. */
  admit(rules: string, seats: string[], runs: OptionRun[]): Promise<{ problems: Problem[]; moves: number; matches: number }>;
  shellUrl: string;
  sandboxUrl: string;
  budget: Budget;
  /** An unfinished table with no move for this long counts as abandoned in the analytics (R-6). */
  analyticsStaleMs: number;
  /** Set on the hosted host (ticket 63): publish and revoke need a Designer's token, publish needs licences inside
   * ADR 0006 (c), and the admin secret issues tokens and revokes anything. The Reference host leaves it unset. */
  hosted?: { adminSecret: string };
  /** The caller's network address, from whoever can vouch for it, never from a header a client may set. Only its keyed
   * hash is stored. The hosted host sends it for the limits in limits.ts. */
  address?: string | null;
  /** Optional Web Push VAPID keys and transport override. */
  push?: PushRuntime;
  /** Changes to the clocks of tables made by "Play with people", for tests. */
  paces?: Partial<Record<Pace, Partial<PaceRules>>>;
};

type ErrorMeta = { code?: string; resetsAt?: string; openTableId?: string | null; retryAfter?: number };

export class HttpError extends Error {
  status: number;
  code?: string;
  resetsAt?: string;
  openTableId?: string | null;
  /** Seconds, for the Retry-After header. */
  retryAfter?: number;
  constructor(status: number, message: string, meta?: ErrorMeta) {
    super(message);
    this.status = status;
    this.code = meta?.code;
    this.resetsAt = meta?.resetsAt;
    this.openTableId = meta?.openTableId;
    this.retryAfter = meta?.retryAfter;
  }
}

const countersByDay = (catalog: Catalog) => {
  const days: Record<string, Counts> = {};
  for (const { day, name, n } of catalog.counters()) (days[day] ??= {})[name] = n;
  return days;
};
const token = () => randomBytes(16).toString('hex');
/** How long a rematch keeps its seats for the last table's players before anyone with the link can have one. */
const KEEP_SEATS_MS = 10 * 60 * 1000;
const pendingRematches = new Map<string, Promise<void>>();
/** Tables from "Play with people" whose room is still being made. Others are seated at one meanwhile, and wait here for it. */
const pendingRooms = new Map<string, Promise<void>>();
/** Seats in the catalogue that their rooms haven't confirmed yet, by token. */
const pendingSeats = new Map<string, Promise<unknown>>();
const sha256 = (s: string) => createHash('sha256').update(s).digest();
/** Distinct testers a private link admits (R-4) until the host admin sets another number. */
const TESTERS_PER_LINK = 50;
const RECLAIM_TTL_MS = 15 * 60 * 1000;
const RECLAIM_RATE_LIMIT = 10;
const RECLAIM_WINDOW_MS = 15 * 60 * 1000;
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const normalizeCode = (raw: string) => raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
const makeRecoveryCode = () => {
  const bytes = randomBytes(6);
  let out = '';
  for (let i = 0; i < 6; i++) out += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  return `${out.slice(0, 3)}-${out.slice(3)}`;
};
/** The hosted host's monthly table limit until the admin sets one (ticket 72). */
const MONTHLY_TABLES = 500;
const monthStart = (now = new Date()) => Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1);
const nextMonthStart = (now = new Date()) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)).toISOString();
/** Who is asking, on a request with no body. Kept out of the address, which may be logged. */
export const TESTER_HEADER = 'x-bgc-tester';
const WAITLIST_TIERS = new Set(['creator_pro', 'host_pass']);
const BOT_DIFFICULTY_SET = new Set<string>(BOT_DIFFICULTIES);
const WAITLIST_MAX_ROWS = 10_000;
const WAITLIST_RATE_LIMIT = 10;
const WAITLIST_WINDOW_MS = 10 * 60_000;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ID = /^[a-z0-9][a-z0-9-]{0,62}$/;
const SEMVER = /^\d+\.\d+\.\d+$/;
// Only these paths make up a version; anything else in a push is refused rather than served.
const PATH = /^(rules\.js|bgc\.json|(ui|assets)\/[A-Za-z0-9._\-/ ]+)$/;
const REPORT_CATEGORIES = new Set(['rules', 'display', 'softlock', 'other']);
const REPORT_RATE_LIMIT = 5;
const REPORT_WINDOW_MS = 10 * 60_000;

async function readJson(req: Request, limit: number): Promise<any> {
  const body = await readBody(req, limit);
  try {
    return JSON.parse(body.toString('utf8') || '{}');
  } catch {
    throw new HttpError(400, 'The request body is not valid JSON.');
  }
}

/** Recordings coming in or being written out, by table and seat. Each is held in memory a few times over, so a host takes so many at once and
 * no more, and few of them from one seat. */
const notesInHand = new Map<string, number>();
const MOST_NOTES_IN_HAND = 12;
const NOTES_IN_HAND_A_SEAT = 2;
const UPLOAD_MS = 15_000;

/** Sends a recording so that a browser plays it and never opens it as a page. */
const recordingResponse = (type: string, base64: string) =>
  new Response(Buffer.from(base64, 'base64'), {
    headers: { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; sandbox", 'content-disposition': 'attachment' },
  });

/** sha256 over the sorted paths and their contents, each length-prefixed so no two file sets collide. */
export function digestOf(files: Record<string, Uint8Array>): string {
  const h = createHash('sha256');
  for (const p of Object.keys(files).sort()) h.update(`${p}\n${files[p].length}\n`).update(files[p]);
  return h.digest('hex');
}

/** What the log says of a request, filled in as it is handled. */
type Seen = { route: string; table?: string; reason?: string };
/** Health answers given again, which are not logged again: anyone could fill the log with them. */
const repeats = new WeakSet<Seen>();
/** Every route `answer` knows, for the log: the address of any other could hold anything. A test keeps the two the same. */
export const ROUTES: ReadonlySet<string> = new Set([
  'POST publish',
  'GET versions/:id',
  'POST versions/:id/revoke',
  'POST games/:id/listing',
  'GET tables',
  'POST tables',
  'GET links/:id',
  'POST links/:id/play',
  'GET tables/:id',
  'POST tables/:id/rematch',
  'POST tables/:id/join',
  'POST tables/:id/start',
  'POST tables/:id/chat-settings',
  'POST tables/:id/voice',
  'GET tables/:id/voice/:id',
  'POST tables/:id/block',
  'GET blocks',
  'DELETE blocks/:id',
  'POST tables/:id/message-reports',
  'GET message-reports',
  'GET message-reports/:id/recording',
  'POST tables/:id/leave',
  'POST tables/:id/expel',
  'POST tables/:id/reclaim-token',
  'POST tables/:id/reclaim',
  'POST tables/:id/seats/:seat/reissue',
  'POST tables/:id/ballot',
  'POST tables/:id/abandon',
  'POST tables/:id/forget',
  'GET push/vapid-public-key',
  'PUT tables/:id/push-subscription',
  'POST tables/:id/push-subscription',
  'DELETE tables/:id/push-subscription',
  'POST tables/:id/push-test',
  'GET tables/:id/public-frame',
  'GET tables/:id/log',
  'GET tables/:id/replay',
  'GET tables/:id/replay/frame',
  'POST tables/:id/feedback',
  'POST tables/:id/reports',
  'POST designers',
  'GET health',
  'GET status',
  'POST limits',
  'POST designers/:id/withdraw',
  'GET games/:id/analytics',
  'POST waitlist',
  'GET qr',
]);
/** The ways into a seat. */
const JOINS = new Set(['POST links/:id/play', 'POST tables/:id/join', 'POST tables/:id/reclaim']);

export async function handleApi(req: Request, ctx: ApiCtx): Promise<Response> {
  const started = Date.now();
  const request = requestId(req.headers);
  const seen: Seen = { route: 'unknown' };
  const room: ApiCtx['room'] = async (tableId, op, body) => {
    const r = await ctx.room(tableId, op, body, request);
    // The room has logged why. Not every caller reads the status, and none may take this for done.
    if (r.status === 500) throw new HttpError(503, 'The table could not be reached. Please try again shortly.');
    return r;
  };
  const res = await answer(req, { ...ctx, room }, request, seen);
  if (seen.table && res.status >= 400 && JOINS.has(seen.route)) ctx.catalog.count({ refusedJoins: 1 });
  if (!repeats.has(seen)) log(res.status >= 500 ? 'request-failed' : 'request', { request, ...seen, status: res.status, ms: Date.now() - started });
  res.headers.set(REQUEST_HEADER, request);
  return res;
}

async function answer(req: Request, ctx: ApiCtx, request: string, seen: Seen): Promise<Response> {
  const send = (status: number, body: unknown, headers: Record<string, string> = {}) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers } });
  try {
    let url: URL;
    let parts: string[];
    try {
      url = new URL(req.url);
      parts = url.pathname.replace(/^\/api\/v1\//, '').split('/').map(decodeURIComponent);
    } catch (e) {
      if (e instanceof URIError || e instanceof TypeError) throw new HttpError(400, 'Bad request.');
      throw e;
    }
    const route = parts[0] === 'tables' && parts.length === 5 && parts[2] === 'seats' && parts[4] === 'reissue'
      ? `${req.method} tables/:id/seats/:seat/reissue`
      : parts[0] === 'tables' && parts.length === 4 && parts[2] === 'voice'
        ? `${req.method} tables/:id/voice/:id`
      : parts[0] === 'push' && parts.length === 2
        ? `${req.method} push/${parts[1]}`
        : `${req.method} ${parts[0]}${parts.length > 1 ? '/:id' : ''}${parts.slice(2).map((p) => `/${p}`).join('')}`;
    if (ROUTES.has(route)) seen.route = route;
    const { catalog } = ctx;
    if (parts[0] === 'tables' && parts[1] && catalog.table(parts[1])) seen.table = parts[1];
    const linkOf = (t: string) => `${ctx.shellUrl}/g/${t}`;
    const frameUrl = (versionId: string) => `${ctx.sandboxUrl}/bundle/${encodeURIComponent(versionId)}/${catalog.version(versionId)?.ui ?? 'ui/index.html'}`;
    const liveVersion = (versionId: string) => {
      const v = catalog.version(versionId);
      if (!v) throw new HttpError(404, 'No such game version.');
      if (v.revoked) throw new HttpError(410, `This game version was withdrawn: ${v.revoked}`);
      return v;
    };
    /** What a version lets a table choose; none for one published before options, or by a game without them. */
    const optionsOf = (v: { options: string | null } | undefined): GameOption[] => (v?.options ? JSON.parse(v.options) : []);
    const changesAt = (t: Table) => changedOptions(optionsOf(catalog.version(t.version_id)), t.options ? (JSON.parse(t.options) as OptionValues) : null);
    const table = (id: string) => catalog.table(id) ?? (() => { throw new HttpError(404, 'No such table.'); })();
    const seatIndexOf = (seat: string): number | null => {
      const m = /^s(\d+)$/.exec(seat);
      return m ? Number(m[1]) : null;
    };
    const isBotSeat = (t: Table, seat: string): boolean => {
      const idx = seatIndexOf(seat);
      return idx !== null && (JSON.parse(t.bots) as number[]).includes(idx);
    };
    const activeHumanSeat = (t: Table, seatToken: unknown, deniedMessage: string): { seat: string; nickname: string } => {
      const info = typeof seatToken === 'string' ? catalog.seatInfo(t.table_id, seatToken) : undefined;
      if (!info || isBotSeat(t, info.seat)) throw new HttpError(403, deniedMessage);
      return info;
    };
    const convertSeatToBot = (tableId: string, seat: string) => catalog.seatsToBots(tableId, [seat]);
    /** The room knows first when a bot takes a seat, and its report can be late. No seat credential is made or used
     * until the room has said who still plays. */
    const settleSeats = async (tableId: string) => {
      const r = await ctx.room(tableId, 'bots');
      if (r.status !== 200 || !Array.isArray(r.body?.bots)) throw new HttpError(503, 'The table could not confirm its seats. Please try again shortly.');
      catalog.seatsToBots(tableId, r.body.bots);
    };
    /** A room call for a table or seat the catalogue has just written. If the room can't be reached, `undo` takes that
     * row back, so nobody is left holding a table or seat they were never given. */
    const roomOrUndo = async (tableId: string, op: string, body: object, undo: () => void) => {
      try {
        return await ctx.room(tableId, op, body);
      } catch (e) {
        undo();
        log('room-unreachable', { request, table: tableId, op, ...fault(e) });
        throw new HttpError(503, 'The table could not be reached. Please try again shortly.');
      }
    };
    /** Asks the room to confirm a seat the catalogue has just written, and takes the seat back (`undo`) if it won't. */
    const takeSeat = async (s: { tableId: string; seat: string; token: string; nickname: string; joined: number; figure?: unknown; back?: boolean }, undo = () => catalog.dropSeat(s.tableId, s.seat, s.joined)) => {
      const asked = (async () => {
        await pendingRooms.get(s.tableId);
        const r = await roomOrUndo(s.tableId, 'seatname', { seat: s.seat, nickname: s.nickname, figure: s.figure, back: s.back, joined: s.joined, alerts: catalog.seatsWithAlerts(s.tableId) }, undo);
        if (r.status !== 200) undo();
        else if (r.body?.started) catalog.markStarted(s.tableId);
        return r;
      })();
      const settled = asked.catch(() => {}).finally(() => pendingSeats.delete(s.token));
      pendingSeats.set(s.token, settled);
      return asked;
    };
    /** Opens this seat again if the match hasn't started. */
    const giveUpSeat = async (tableId: string, seat: string, joined: number, reason: string) => {
      const r = await ctx.room(tableId, 'leave', { seat, waiting: true, reason });
      if (r.status === 200 && r.body.released) catalog.dropSeat(tableId, seat, joined);
      return r.status === 200;
    };
    /** The seat a player took at `t` with an earlier press, if it is still one to send them to: at a table that waits, or at a match they
     * have never opened. 'again' when the catalogue has changed meanwhile and must be read again. */
    const seatFromBefore = async (t: Table, testerId: string) => {
      const mine = catalog.seatOf(testerId, t.table_id)!;
      const pending = pendingSeats.get(mine.token);
      if (pending) {
        await pending;
        return 'again';
      }
      const room = await ctx.room(t.table_id, 'opened');
      if (room.status === 404) {
        catalog.dropTable(t.table_id); // the host stopped before its room was made
        return null;
      }
      if (room.status !== 200) return null;
      catalog.seatsToBots(t.table_id, room.body.bots);
      if (room.body.started) catalog.markStarted(t.table_id);
      if (catalog.seatOf(testerId, t.table_id)?.token !== mine.token) return 'again';
      if (room.body.bots.includes(mine.seat)) return null;
      if (keptApart(t, testerId)) {
        if (!room.body.started) await giveUpSeat(t.table_id, mine.seat, mine.joined, 'Your seat was given up.');
        return null;
      }
      if (room.body.started) return room.body.opened.includes(mine.seat) ? null : mine;
      if (mine.player_id) return mine;
      // Says that they are back. A room that never heard of the seat hears of it now.
      const r = await takeSeat({ tableId: t.table_id, seat: mine.seat, token: mine.token, nickname: mine.nickname, joined: mine.joined }, () => {});
      if (r.body?.code === 'SEAT_RELEASED') catalog.dropSeat(t.table_id, mine.seat, mine.joined); // its report is on the way
      return r.status === 200 ? mine : r.status === 409 ? 'again' : null; // or the match has started since
    };
    const asking = readTesterId(req.headers.get(TESTER_HEADER));
    const bearer = /^Bearer (\S+)$/.exec(req.headers.get('authorization') ?? '')?.[1];
    const hosted = ctx.hosted;
    const isAdmin = !!hosted?.adminSecret && !!bearer && timingSafeEqual(sha256(bearer), sha256(hosted.adminSecret));
    /** On the hosted host, the Designer whose token this request carries; the Reference host asks for none. */
    const designer = () => {
      if (!bearer) throw new HttpError(401, 'The hosted host needs your Designer token: set BGC_TOKEN and push again.');
      return catalog.designerByHash(sha256(bearer).toString('hex')) ?? (() => { throw new HttpError(403, 'That Designer token is not valid here.'); })();
    };
    /** Counts this call against the visitor's limits, or refuses it. Only the hosted host has strangers to limit, and its
     * admin and Designers (`bgc`) are not strangers. */
    const limit = (action: RateAction, who: Omit<Visitor, 'address'>) => {
      if (!hosted || isAdmin || (bearer && catalog.designerByHash(sha256(bearer).toString('hex')))) return;
      const now = Date.now();
      const over = takeTurn(catalog, action, { ...who, address: addressHash(catalog, ctx.address, now) }, now);
      if (over) throw new HttpError(429, over.message, { code: 'RATE_LIMITED', resetsAt: new Date(now + over.retryAfter * 1000).toISOString(), retryAfter: over.retryAfter });
    };
    const monthlyTableLimit = () => Number(catalog.setting('monthly_table_limit') ?? MONTHLY_TABLES);
    const testerLimit = () => Number(catalog.setting('testers_per_link') ?? TESTERS_PER_LINK);
    const paceRules = (pace: Pace): PaceRules => ({ ...PACES[pace], ...ctx.paces?.[pace] });
    const quickMatch = (pace: Pace): QuickMatch => {
      const { turnSeconds: _, ...rules } = paceRules(pace);
      return { pace, ...rules };
    };
    /** Whether a block keeps this browser from a table strangers can find, or its rematch. Whoever has a private table's link was invited. */
    const keptApart = (t: Table, testerId: string | null) => (testerId && t.visibility !== 'private' ? catalog.keptApart(testerId, t.table_id) : null);
    /** The seats of `open` a player from outside may have. A rematch keeps the others for the last table's players at first. */
    const openToAll = (t: Table, open: number[]) => {
      const held: Record<string, string> = Date.now() - t.created > KEEP_SEATS_MS ? {} : JSON.parse(t.held ?? '{}');
      return open.filter((i) => !held[`s${i}`]);
    };
    const openSeatsAt = (t: Table) => {
      const bots = new Set<number>(JSON.parse(t.bots));
      const taken = new Set(catalog.seatsAt(t.table_id).map((s) => s.seat));
      return Array.from({ length: t.seats }, (_, i) => i).filter((i) => !bots.has(i) && !taken.has(`s${i}`));
    };
    const findOpenTable = (linkToken: string, testerId: string | null, excludeTableId?: string): string | null => {
      for (const candidate of catalog.openTablesForLink(linkToken)) {
        if (candidate.table_id === excludeTableId || keptApart(candidate, testerId)) continue;
        const ver = catalog.version(candidate.version_id);
        if (!ver || ver.revoked) continue;
        if (openToAll(candidate, openSeatsAt(candidate)).length) return candidate.table_id;
      }
      return null;
    };
    /** A table with room, for the player who found `t` full: from a public table, only one that is listed too. */
    const openTableLike = (t: Table, testerId: string | null): string | null => {
      if (t.visibility === 'private') return findOpenTable(t.link_token, testerId, t.table_id);
      return publicTables(testerId, catalog.version(t.version_id)?.game_id).find((o) => o.tableId !== t.table_id)?.tableId ?? null;
    };
    const publicTables = (testerId: string | null, gameId?: string) =>
      catalog.openPublicTables(gameId ?? null).flatMap((row) => (keptApart(row, testerId) ? [] : buildOpenTableListing(row, row.game_id, row.game_name) ?? []));
    /** Null until the host has sat down: whoever holds the first seat no bot has runs the table, and that must be the player who made it. */
    const buildOpenTableListing = (t: Table, gameId: string, gameName: string) => {
      const bots = JSON.parse(t.bots) as number[];
      const seated = catalog.seatsAt(t.table_id).filter((s) => !bots.includes(Number(s.seat.slice(1)))); // a player who left keeps their row, but a bot has the seat
      const humanSeatsTaken = seated.length;
      const botCount = bots.length;
      const openHumanSeats = t.seats - humanSeatsTaken - botCount;
      // At a table for whoever arrives next, any seat may be empty: the first one taken is the host's.
      const hostSeat = Array.from({ length: t.seats }, (_, i) => i).find((i) => !bots.includes(i) && (!t.pace || seated.some((s) => s.seat === `s${i}`)));
      const hostNickname = seated.find((s) => s.seat === `s${hostSeat}`)?.nickname;
      if (openHumanSeats <= 0 || hostNickname === undefined) return null;
      return {
        tableId: t.table_id,
        gameId,
        gameName,
        seats: t.seats,
        humanSeatsTaken,
        botCount,
        openHumanSeats,
        hostNickname,
        turnSeconds: t.turn_seconds,
        changedOptions: changesAt(t),
        created: t.created,
        joinUrl: `${ctx.shellUrl}/t/${t.table_id}`,
      };
    };
    const checkTesterCap = (linkToken: string, testerId: string | null, openTable: () => string | null) => {
      if (catalog.testers(linkToken) < testerLimit() || (testerId && catalog.hasTester(linkToken, testerId))) return;
      throw new HttpError(403, `This private link has reached its ${testerLimit()}-tester invite limit.`, { code: 'TESTER_CAP_REACHED', resetsAt: nextMonthStart(), openTableId: openTable() });
    };
    /** Refuses a new table past the host's caps. */
    const checkNewTable = (openTable: () => string | null) => {
      if (catalog.tableCount() >= ctx.budget.maxRooms)
        throw new HttpError(429, `The local budget guard caps this runtime at ${ctx.budget.maxRooms} rooms, so no new table can start.`, { code: 'TABLE_CEILING_REACHED', openTableId: openTable() });
      // The hosted host's spend cap (ticket 72): Workers Paid has no hard cap, so new tables stop at a monthly limit.
      if (hosted && catalog.tablesSince(monthStart()) >= monthlyTableLimit())
        throw new HttpError(429, `This host has started its ${monthlyTableLimit()} tables for the month, so no new table can start until the 1st.`, { code: 'MONTHLY_TABLE_CAP_REACHED', resetsAt: nextMonthStart(), openTableId: openTable() });
    };
    const quotaFor = (linkToken: string) => {
      const limit = hosted ? monthlyTableLimit() : Math.min(monthlyTableLimit(), ctx.budget.maxRooms);
      const started = catalog.tablesSince(monthStart());
      return {
        testersUsed: catalog.testers(linkToken),
        testersLimit: testerLimit(),
        monthlyTablesRemaining: Math.max(0, limit - started),
        monthlyTablesLimit: limit,
        resetsAt: nextMonthStart(),
      };
    };
    const admin = () => {
      if (!hosted) throw new HttpError(404, 'No such API route.');
      if (!isAdmin) throw new HttpError(403, 'Only the host admin can do that.');
    };

    switch (route) {
      case 'POST publish': {
        const owner = hosted ? designer().designer_id : null;
        const body = await readJson(req, Math.ceil(ctx.budget.maxBundleBytes * 1.4) + 1_000_000);
        const { manifest, files: encoded } = body ?? {};
        if (!encoded || typeof encoded !== 'object') throw new HttpError(400, 'Send {manifest, files: {path: base64}}.');
        const files: Record<string, Uint8Array> = {};
        let bytes = 0;
        for (const [p, b64] of Object.entries(encoded)) {
          if (typeof b64 !== 'string') throw new HttpError(400, `File ${p} must be base64 text.`);
          files[p] = Buffer.from(b64, 'base64');
          bytes += files[p].length;
        }
        if (bytes > ctx.budget.maxBundleBytes) throw new HttpError(413, `This game is ${bytes} bytes, over the local budget guard's ${ctx.budget.maxBundleBytes} byte limit.`);
        if (!manifest || !ID.test(manifest.id) || !SEMVER.test(manifest.version) || typeof manifest.name !== 'string' || !manifest.name.trim())
          throw new HttpError(400, 'The manifest needs an id (lower-case letters, digits, dashes), a name and a version like 1.0.0.');
        const seatCount = (n: unknown) => Number.isInteger(n) && (n as number) >= 1 && (n as number) <= 16;
        if (!seatCount(manifest.minSeats) || !seatCount(manifest.maxSeats) || manifest.minSeats > manifest.maxSeats)
          throw new HttpError(400, 'The manifest needs minSeats and maxSeats, whole numbers from 1 to 16 (bgc push adds them from the game).');
        const problem = manifestProblem(manifest) ?? optionsProblem(manifest.options, manifest.minSeats, manifest.maxSeats) ?? (hosted ? licenceProblem(manifest) : null);
        if (problem) throw new HttpError(400, problem);
        // A bgc.json from before Host protocol v1 names no version and speaks v1 (ticket 59).
        const protocol = manifest.hostProtocol ?? 1;
        if (!HOST_PROTOCOL_VERSIONS.includes(protocol))
          throw new HttpError(400, `bgc.json: "hostProtocol" is ${JSON.stringify(protocol)}, and this host speaks ${HOST_PROTOCOL_VERSIONS.join(', ')}. Update the Kit the game is built with.`);
        // A game with no owner is the host's own: a Designer who could push to it would take over its link and its public listing.
        const held = catalog.game(manifest.id);
        if (hosted && held && held.owner !== owner) throw new HttpError(403, `The game id "${manifest.id}" is already taken.`);
        for (const p of Object.keys(files)) if (!PATH.test(p) || p.split('/').includes('..')) throw new HttpError(400, `${p} is not a path a game version may hold.`);
        if (!files['rules.js']) throw new HttpError(400, 'A game version needs rules.js.');
        const digest = digestOf(files);
        const versionId = `${manifest.id}@${manifest.version}+${digest}`;
        // A semver is published once, even with identical bytes: esbuild drops comments, so a source edit can
        // bundle to the same digest, and the creator still meant a new version (checks/R-3).
        if (catalog.versionBySemver(manifest.id, manifest.version))
          throw new HttpError(409, `${manifest.id}@${manifest.version} already exists, and versions are immutable. Raise "version" in bgc.json and push again.`);
        // Admission before storage, so a refused version holds no bytes and no semver.
        const seats = Array.from({ length: manifest.maxSeats }, (_, i) => `s${i}`);
        // Every single value of every option, as the first matches bgc fuzz plays; it goes on to the pairs, which a push has no time for.
        const { runs, singles } = optionRuns({ minSeats: manifest.minSeats, maxSeats: manifest.maxSeats, options: manifest.options ?? undefined });
        const admission = await ctx.admit(Buffer.from(files['rules.js']).toString('utf8'), seats, runs.slice(0, singles)).catch((e: Error) => {
          if (e instanceof HttpError) throw e; // the host failed, not the version
          return { problems: [{ kind: 'stuck', message: e.message }] as Problem[], moves: 0, matches: 0 };
        });
        if (admission.problems.length)
          throw new HttpError(422, `This version did not pass admission (${admission.problems.length} problem${admission.problems.length === 1 ? '' : 's'}): ${admission.problems.map((p) => (p.seed === undefined ? p.message : describeProblem({ ...p, seed: p.seed, seq: p.seq ?? 0 }))).join('; ')}. Run bgc fuzz with --seed to play a seed again.`);
        // Bytes first: a catalog row never points at a bundle that is not in R2.
        for (const [p, b] of Object.entries(files)) await ctx.bucket.put(`bundle/${versionId}/${p}`, b);
        const ui = typeof manifest.ui === 'string' ? `ui/${manifest.ui.split('/').at(-1)}` : null;
        catalog.addVersion({ version_id: versionId, game_id: manifest.id, semver: manifest.version, name: manifest.name, digest, ui: ui && files[ui] ? ui : null, min_seats: manifest.minSeats, max_seats: manifest.maxSeats, ai: JSON.stringify(manifest.ai), host_protocol: protocol, bot_difficulty: manifest.botDifficulty ? 1 : 0, options: manifest.options?.length ? JSON.stringify(knownOptions(manifest.options)) : null }, token(), owner);
        const linkToken = catalog.game(manifest.id)!.link_token;
        return send(200, { versionId, link: linkOf(linkToken), linkToken, admission: { matches: admission.matches, moves: admission.moves } });
      }
      case 'GET versions/:id': {
        const v = catalog.version(parts[1]) ?? (() => { throw new HttpError(404, 'No such game version.'); })();
        return send(200, { versionId: v.version_id, gameId: v.game_id, version: v.semver, name: v.name, ui: v.ui, ai: v.ai && JSON.parse(v.ai), frameUrl: frameUrl(v.version_id), revoked: v.revoked, created: v.created });
      }
      case 'POST versions/:id/revoke': {
        const v = catalog.version(parts[1]) ?? (() => { throw new HttpError(404, 'No such game version.'); })();
        if (hosted && !isAdmin && catalog.game(v.game_id)?.owner !== designer().designer_id) throw new HttpError(403, 'Only the Designer who published this game can withdraw it.');
        const { reason } = await readJson(req, 10_000);
        const why = typeof reason === 'string' && reason.trim() ? reason.trim().slice(0, 500) : 'The creator withdrew this version.';
        catalog.revoke(v.version_id, why);
        const tables = catalog.tablesOn(v.version_id);
        await Promise.all(tables.map((t) => ctx.room(t.table_id, 'revoke', { reason: catalog.version(v.version_id)!.revoked })));
        return send(200, { versionId: v.version_id, revoked: true, tables: tables.length });
      }
      case 'POST games/:id/listing': {
        // Clearing a name for the public directory is a legal call, so it is the host admin's, one name at a time.
        if (!isAdmin) throw new HttpError(403, 'Only the host admin can do that.');
        const game = catalog.game(parts[1]);
        if (!game) throw new HttpError(404, 'No such game.');
        const { listed } = await readJson(req, 10_000);
        if (typeof listed !== 'boolean') throw new HttpError(400, 'Send {"listed": true} or {"listed": false}.');
        const name = listed ? catalog.version(game.latest)!.name : null;
        catalog.setListedName(game.game_id, name);
        return send(200, { gameId: game.game_id, listedName: name });
      }
      case 'GET tables': {
        if (url.searchParams.get('visibility') !== 'public') throw new HttpError(404, 'No such API route.');
        const tables = publicTables(asking, url.searchParams.get('gameId')?.trim() || undefined);
        return send(200, { tables });
      }
      case 'POST tables': {
        const { linkToken, seats, bots = [], botDifficulty, options: rawOptions, turnSeconds, testerId: rawTesterId, visibility: rawVisibility = 'private', nickname } = await readJson(req, 10_000);
        const game = typeof linkToken === 'string' ? catalog.gameByLink(linkToken) : undefined;
        if (!game) throw new HttpError(404, 'That private link does not exist.');
        const v = liveVersion(game.latest);
        if (rawVisibility !== 'private' && rawVisibility !== 'public')
          throw new HttpError(400, 'visibility must be "private" or "public".');
        const visibility: TableVisibility = rawVisibility;
        if (visibility === 'public' && game.listed_name !== v.name) {
          throw new HttpError(403, 'Only cleared public games can open a public table.', {
            code: 'PUBLIC_LISTING_NOT_ALLOWED',
          });
        }
        if (!Number.isInteger(seats) || seats < v.min_seats || seats > v.max_seats)
          throw new HttpError(400, v.min_seats === v.max_seats ? `${v.name} is for exactly ${v.min_seats} players.` : `${v.name} is for ${v.min_seats} to ${v.max_seats} players.`);
        if (!Array.isArray(bots) || bots.some((b) => !Number.isInteger(b) || b < 0 || b >= seats) || new Set(bots).size !== bots.length)
          throw new HttpError(400, 'bots must list distinct seat indices below seats.');
        if (botDifficulty !== undefined && (typeof botDifficulty !== 'string' || !BOT_DIFFICULTY_SET.has(botDifficulty)))
          throw new HttpError(400, 'botDifficulty must be easy, normal, or hard.');
        // A game whose bots play one way has no tiers to keep.
        const difficulty = v.bot_difficulty ? (botDifficulty as BotDifficulty | undefined) : undefined;
        if (turnSeconds !== undefined && (typeof turnSeconds !== 'number' || !(turnSeconds > 0) || turnSeconds > 30 * 86_400))
          throw new HttpError(400, 'turnSeconds must be a positive number of seconds, at most 30 days.');
        const declared = optionsOf(v);
        const chosen = resolveOptions(declared, rawOptions, seats);
        if (!chosen.ok) throw new HttpError(400, chosen.error);
        const options = declared.length ? chosen.values : undefined;
        // The seat is taken by a second call. A name that call would refuse must not leave an empty table behind.
        if (typeof nickname === 'string' && isRefused(nickname.trim().slice(0, 40), 'name')) throw new HttpError(400, 'That name has a word this table doesn’t allow. Choose another.', { code: 'NAME_REFUSED' });
        const testerId = readTesterId(rawTesterId);
        // Validate tester-cap eligibility before creating a table so a 403 never leaves an orphaned table or consumes monthly quota.
        if (visibility === 'private') checkTesterCap(linkToken, testerId, () => findOpenTable(linkToken, testerId));
        checkNewTable(() => findOpenTable(linkToken, testerId));
        limit('tables', { browser: testerId, link: linkToken });
        const tableId = token();
        const seatIds = Array.from({ length: seats }, (_, i) => `s${i}`);
        const quick = visibility === 'public' && seats - bots.length >= 2 ? quickMatch(paceOf(turnSeconds)) : undefined;
        catalog.addTable({ table_id: tableId, version_id: v.version_id, link_token: linkToken, seats, bots: JSON.stringify(bots), bot_difficulty: difficulty ?? null, options: options ? JSON.stringify(options) : null, turn_seconds: turnSeconds ?? null, visibility, ...(quick ? { pace: quick.pace } : {}) });
        const r = await roomOrUndo(tableId, 'init', { version: v.version_id, seats: seatIds, bots: bots.map((b: number) => seatIds[b]), ...(difficulty ? { botDifficulty: difficulty } : {}), ...(options ? { options } : {}), seed: hashSeed(v.version_id), turnSeconds, ...(quick ? { quick } : {}), chat: { strangers: visibility !== 'private', filter: true, reactionsOnly: false } }, () => catalog.dropTable(tableId));
        if (r.status !== 200) {
          catalog.dropTable(tableId);
          throw new HttpError(r.status === 409 || r.status === 503 ? r.status : 422, r.body?.error ?? 'The table could not start.');
        }
        return send(200, { tableId, joinUrl: `${ctx.shellUrl}/t/${tableId}`, visibility, botDifficulty: difficulty ?? 'normal' });
      }
      case 'GET links/:id': {
        // What the game landing page needs to offer a table: the private link's current game, seat range, open tables, and non-sensitive quota headroom.
        const game = catalog.gameByLink(parts[1]);
        if (!game) throw new HttpError(404, 'That private link does not exist.');
        const v = liveVersion(game.latest);
        return send(200, {
          gameId: game.game_id,
          name: v.name,
          versionId: v.version_id,
          minSeats: v.min_seats,
          maxSeats: v.max_seats,
          botDifficulty: v.bot_difficulty === 1,
          options: optionsOf(v),
          publicListed: game.listed_name === v.name,
          playing: catalog.playingNow(game.game_id),
          openTables: publicTables(asking, game.game_id), // a private table is only for whoever has its own link
          ...quotaFor(parts[1]),
        });
      }
      case 'POST links/:id/play': {
        const linkToken = parts[1];
        const game = catalog.gameByLink(linkToken);
        if (!game) throw new HttpError(404, 'That private link does not exist.');
        const { nickname, testerId: rawTesterId, pace, figure } = await readJson(req, 10_000);
        const v = liveVersion(catalog.gameByLink(linkToken)!.latest);
        if (game.listed_name !== v.name) throw new HttpError(403, 'Only cleared public games can open a public table.', { code: 'PUBLIC_LISTING_NOT_ALLOWED' });
        if (v.max_seats < 2) throw new HttpError(409, `${v.name} is for one player.`);
        if (!isPace(pace)) throw new HttpError(400, 'pace must be "live" or "slow".');
        const name = typeof nickname === 'string' ? nickname.trim().slice(0, 40) : '';
        if (!name) throw new HttpError(400, 'Choose a nickname to join.');
        if (isRefused(name, 'name')) throw new HttpError(400, 'That name has a word this table doesn’t allow. Choose another.', { code: 'NAME_REFUSED' });
        const testerId = readTesterId(rawTesterId);
        if (!testerId) throw new HttpError(400, 'Send the testerId this browser joins tables with.'); // or a second press could seat them against themselves
        const { turnSeconds } = paceRules(pace);
        const seats = Math.max(2, v.min_seats);
        /** Tables that turned out to have no seat for this player. */
        const passed = new Set<string>();
        let counted = false;
        for (;;) {
          // From here to the seat in the catalogue nothing waits, so people who arrive together are seated one after another.
          const tables = catalog.waitingTables(game.game_id, pace).filter((other) => !passed.has(other.table_id));
          // They may have pressed before: another tab, or an answer that never reached them, even if the match has started since.
          const before = [...tables, ...catalog.startedWith(testerId, game.game_id, pace)].find((other) => {
            const mine = !passed.has(other.table_id) && catalog.seatOf(testerId, other.table_id);
            return mine && !isBotSeat(other, mine.seat);
          });
          if (before) {
            const mine = await seatFromBefore(before, testerId);
            if (mine === 'again') continue;
            passed.add(before.table_id);
            if (!mine) continue;
            // Only an account opens a seat that is in one.
            if (mine.player_id) throw new HttpError(409, 'You already have a seat at a table that is waiting.', { code: 'ALREADY_SEATED', openTableId: before.table_id });
            return send(200, { tableId: before.table_id, seat: mine.seat, token: mine.token, nickname: mine.nickname, gameName: v.name, opened: false, again: true });
          }
          let t = tables.find((other) =>
            !catalog.seatOf(testerId, other.table_id) && !changesAt(other).length && !keptApart(other, testerId) && openSeatsAt(other).length > 0 &&
            (buildOpenTableListing(other, game.game_id, v.name) || Date.now() - other.created > HOST_SITS_MS)); // one just made by hand is its maker's to sit at first
          if (!t) checkNewTable(() => null);
          if (!counted) limit('joins', { browser: testerId, link: linkToken });
          counted = true;
          const opened = !t;
          if (!t) {
            limit('tables', { browser: testerId, link: linkToken });
            const tableId = token();
            const declared = optionsOf(v);
            const chosen = resolveOptions(declared, undefined, seats);
            if (!chosen.ok) throw new HttpError(422, chosen.error);
            const options = declared.length ? chosen.values : undefined;
            catalog.addTable({ table_id: tableId, version_id: v.version_id, link_token: linkToken, seats, bots: '[]', options: options ? JSON.stringify(options) : null, turn_seconds: turnSeconds, visibility: 'public', pace });
            t = table(tableId);
            const undo = () => catalog.dropTable(tableId);
            const made = roomOrUndo(tableId, 'init', { version: v.version_id, seats: Array.from({ length: seats }, (_, i) => `s${i}`), bots: [], ...(options ? { options } : {}), seed: hashSeed(v.version_id), turnSeconds, quick: quickMatch(pace), chat: { strangers: true, filter: true, reactionsOnly: false } }, undo)
              .then((r) => {
                if (r.status === 200) return;
                undo();
                throw new HttpError(r.status === 409 || r.status === 503 ? r.status : 422, r.body?.error ?? 'The table could not start.');
              })
              .finally(() => pendingRooms.delete(tableId));
            pendingRooms.set(tableId, made);
          }
          const tableId = t.table_id;
          const seat = `s${openSeatsAt(t)[0]}`;
          const seatToken = token();
          const joined = Date.now();
          catalog.addSeat({ token: seatToken, table_id: tableId, seat, nickname: name, link_token: linkToken, tester_id: testerId, joined });
          const r = await takeSeat({ tableId, seat, token: seatToken, nickname: name, joined, figure });
          if (r.status === 200) return send(200, { tableId, seat, token: seatToken, nickname: name, gameName: v.name, opened });
          // The host stopped between listing this table and making its room, so there is nothing to wait at.
          if (r.status === 404) catalog.dropTable(tableId);
          // Its first player has just started it with bots, and the catalogue may not have heard.
          else if (r.status !== 409) throw new HttpError(r.status, r.body?.error ?? 'That seat could not be taken. Please try again.', { code: r.body?.code });
          passed.add(tableId);
        }
      }
      case 'GET tables/:id': {
        const t = table(parts[1]);
        const v = catalog.version(t.version_id);
        const bots = new Set<number>(JSON.parse(t.bots));
        const taken = new Map(catalog.seatsAt(t.table_id).map((s) => [s.seat, s.nickname]));
        const seats = Array.from({ length: t.seats }, (_, i) => ({ seat: `s${i}`, bot: bots.has(i), nickname: taken.get(`s${i}`) ?? null }));
        const phase = t.ended !== null ? 'ended' : t.started !== null ? 'live' : 'waiting';
        const matchStats = t.ended !== null
          ? {
              winners: t.winners ? (JSON.parse(t.winners) as string[]) : [],
              scores: t.scores ? (JSON.parse(t.scores) as Record<string, number>) : null,
              moves: t.moves,
              endedAt: t.ended,
              durationMs: Math.max(0, t.ended - (t.started ?? t.created)),
            }
          : {};
        // A caller who sends a seat token also learns which seat it still holds, if any.
        const holder = bearer ? catalog.players.holder(t.table_id, bearer) : undefined;
        const held: { seat?: string | null; linked?: true } = bearer ? { seat: holder?.seat ?? null, ...(holder?.playerId ? { linked: true } : {}) } : {};
        // Only from a seat here, or a blocker could look for somebody under a new name at tables they are not at.
        const blocked = asking && held.seat ? { blocked: Object.fromEntries(catalog.blockedSeats(asking, t.table_id).map((b) => [b.seat, b.block_id])) } : {};
        // The link token also opens the creator's dashboard, so a table strangers can find, or its rematch, does not carry it.
        // Its rematch is private to the players, so only they are told where it is.
        const closed = t.visibility === 'private';
        return send(200, { ...held, ...blocked, tableId: t.table_id, versionId: t.version_id, gameName: v?.name ?? null, phase, ended: t.ended !== null, ...matchStats, session: scoreAt(t), ranked: false, visibility: t.visibility === 'public' ? 'public' : 'private', seats, botDifficulty: (t.bot_difficulty as BotDifficulty | null) ?? 'normal', changedOptions: changesAt(t), ...(closed ? { linkToken: t.link_token } : {}), turnSeconds: t.turn_seconds, pace: t.pace, rematchOf: catalog.rematchOf(t.table_id)?.slice(0, 8) ?? null, rematchTableId: closed || held.seat ? t.rematch_table_id ?? null : null, openTableId: seats.some((s) => !s.bot && s.nickname === null) ? null : openTableLike(t, asking), frameUrl: frameUrl(t.version_id), revoked: v?.revoked ?? null });
      }
      case 'POST tables/:id/rematch': {
        const t = table(parts[1]);
        const { token: seatToken, swap } = await readJson(req, 10_000);
        const seat = activeHumanSeat(t, seatToken, 'Only a player seated at this table can start a rematch.');
        if (t.ended === null) throw new HttpError(409, 'This match has not finished, so a rematch cannot start yet.');
        const v = liveVersion(t.version_id);
        const claimed = catalog.claimRematch(t.table_id, token(), swap === true, () => {
          checkNewTable(() => openTableLike(t, catalog.testerAt(t.table_id, seat.seat)));
          limit('tables', seatVisitor(catalog, t.table_id, seat.seat));
        });
        if (!claimed) throw new HttpError(404, 'No such table.');
        const nextTableId = claimed.tableId;
        /** Whoever opened the rematch decided this, and that may not be who asks now. */
        const isSwapped = (id: string) => Object.entries(JSON.parse(table(id).held ?? '{}')).some(([now, before]) => now !== before);
        let work = pendingRematches.get(t.table_id);
        if (!work) {
          const undo = () => catalog.clearRematch(t.table_id, nextTableId);
          // Shared from before its first wait: two requests repairing one rematch must not undo each other's work.
          work = (async () => {
            // A host that stopped between claiming the table and starting its room left a link to nothing: start it now.
            if (!claimed.created && (await ctx.room(nextTableId, 'bots')).status !== 404) return;
            const bots: number[] = JSON.parse(table(nextTableId).bots); // a swap moved them too
            const last = (await ctx.room(t.table_id, 'bots').catch(() => null))?.body;
            const chat = last?.chat; // the host's choice carries on
            const seatIds = Array.from({ length: t.seats }, (_, i) => `s${i}`);
            const lastFigures = moveFigures(last?.figures, rematchSeats(seatIds, isSwapped(nextTableId)));
            const r = await roomOrUndo(nextTableId, 'init', {
              version: v.version_id,
              seats: seatIds,
              ...(Object.keys(lastFigures).length ? { lastFigures } : {}),
              bots: bots.map((b) => seatIds[b]),
              ...(t.bot_difficulty ? { botDifficulty: t.bot_difficulty as BotDifficulty } : {}),
              ...(t.options ? { options: JSON.parse(t.options) as OptionValues } : {}),
              seed: hashSeed(v.version_id),
              turnSeconds: t.turn_seconds ?? undefined,
              chat: { strangers: t.visibility !== 'private', filter: chat?.filter ?? true, reactionsOnly: chat?.reactionsOnly ?? false },
            }, undo);
            if (r.status !== 200) {
              undo();
              throw new HttpError(r.status === 409 || r.status === 503 ? r.status : 422, r.body?.error ?? 'The rematch table could not start.');
            }
            // The rematch exists now, whether or not the old table hears of it: its players also find it by reloading.
            await ctx.room(t.table_id, 'rematch', { tableId: nextTableId, swapped: isSwapped(nextTableId), initiatedBy: seat.nickname, playersOnly: t.visibility !== 'private' })
              .catch((e) => log('rematch-not-announced', { request, table: t.table_id, ...fault(e) }));
          })();
          pendingRematches.set(t.table_id, work);
          try {
            await work;
          } finally {
            pendingRematches.delete(t.table_id);
          }
        } else await work;
        return send(200, { tableId: nextTableId, swapped: isSwapped(nextTableId), joinUrl: `${ctx.shellUrl}/t/${nextTableId}` });
      }
      case 'POST tables/:id/join': {
        const t = table(parts[1]);
        const v = liveVersion(t.version_id);
        const { nickname, testerId: rawTesterId, figure, from, guest } = await readJson(req, 10_000);
        const name = typeof nickname === 'string' ? nickname.trim().slice(0, 40) : '';
        if (!name) throw new HttpError(400, 'Choose a nickname to join.');
        const testerId = readTesterId(rawTesterId);
        // At a rematch, a player's token from the last table says which seat was theirs, and whose account it is in.
        const last = typeof from === 'string' && t.held ? catalog.rematchOf(t.table_id) : undefined;
        const was = last && catalog.players.holder(last, from);
        const { playerId, deviceId } = (guest !== true && was) || {}; // someone signed in may choose to sit here as a guest
        /** For a player with an account who is already here on another device: this browser's own way in to that seat. */
        const seatHere = async () => (playerId && deviceId ? playerCalls(ctx).openSeat(playerId, deviceId, t.table_id, testerId) : null);
        const already = await seatHere();
        if (already) return send(200, { seat: already.seat, token: already.token, gameName: v.name });
        await pendingRooms.get(t.table_id);
        if (t.visibility === 'private') checkTesterCap(t.link_token, testerId, () => openTableLike(t, testerId));
        const apart = keptApart(t, testerId);
        if (apart)
          throw new HttpError(403, apart === 'by-me' ? 'Someone you blocked is at this table.' : 'You can’t join this table.', { code: 'TABLE_UNAVAILABLE', openTableId: openTableLike(t, testerId) });
        const fresh = table(t.table_id); // read again: it may have changed while the body arrived
        const open = openSeatsAt(fresh);
        const held: Record<string, string> = JSON.parse(fresh.held ?? '{}');
        const mine = was && Object.keys(held).find((s) => held[s] === was.seat);
        if (mine && !open.includes(Number(mine.slice(1)))) {
          const now = await seatHere(); // their other device may have sat down a moment ago
          if (now) return send(200, { seat: now.seat, token: now.token, gameName: v.name });
          throw new HttpError(409, 'You already have a seat in this rematch.', { code: 'ALREADY_SEATED' });
        }
        const free = mine ? Number(mine.slice(1)) : open.find((i) => !held[`s${i}`]) ?? openToAll(fresh, open)[0];
        if (free === undefined && open.length)
          throw new HttpError(409, 'The open seats are kept for players from the last game.', { code: 'SEATS_KEPT', openTableId: openTableLike(t, testerId) });
        if (free === undefined) {
          throw new HttpError(409, 'Every seat at this table is taken.', {
            code: 'TABLE_FULL',
            openTableId: openTableLike(t, testerId),
          });
        }
        limit('joins', { browser: testerId, link: t.link_token });
        const seatToken = token();
        const joined = Date.now();
        catalog.addSeat({ token: seatToken, table_id: t.table_id, seat: `s${free}`, nickname: name, link_token: t.link_token, tester_id: testerId, joined });
        if (playerId && deviceId) catalog.players.claim(playerId, { deviceId, testerId }, { tableId: t.table_id, token: seatToken }, Date.now(), true);
        const roomRes = await takeSeat({ tableId: t.table_id, seat: `s${free}`, token: seatToken, nickname: name, joined, figure, back: !!mine });
        if (roomRes.status !== 200) throw new HttpError(roomRes.status, roomRes.body?.error ?? 'That seat could not be taken. Please try again.', { code: roomRes.body?.code });
        if (!mine) catalog.passSeatsOn(t.table_id, [`s${free}`]);
        return send(200, { seat: `s${free}`, token: seatToken, gameName: v.name });
      }
      case 'POST tables/:id/start': {
        const t = table(parts[1]);
        liveVersion(t.version_id);
        const body = await readJson(req, 10_000);
        const seatToken = typeof body.token === 'string' ? body.token : bearer;
        const { seat } = activeHumanSeat(t, seatToken, 'Only the table host can start the match early.');
        const r = await ctx.room(t.table_id, 'start', { by: seat, held: catalog.seatsAt(t.table_id).map((s) => s.seat) });
        if (r.status === 200) {
          catalog.seatsToBots(t.table_id, r.body.bots);
          catalog.markStarted(t.table_id);
        }
        return send(r.status, r.body);
      }
      case 'POST tables/:id/chat-settings': {
        const t = table(parts[1]);
        liveVersion(t.version_id);
        const { token: seatToken, filter, reactionsOnly } = await readJson(req, 10_000);
        const { seat } = activeHumanSeat(t, seatToken, 'Only the table host can change the chat.');
        const change = Object.entries({ filter, reactionsOnly }).filter(([, v]) => v !== undefined);
        if (!change.length || change.some(([, v]) => typeof v !== 'boolean')) throw new HttpError(400, 'Send filter or reactionsOnly, true or false.');
        const r = await ctx.room(t.table_id, 'chatsettings', { by: seat, ...Object.fromEntries(change) });
        return send(r.status, r.body);
      }
      case 'POST tables/:id/voice': {
        const t = table(parts[1]);
        liveVersion(t.version_id);
        // The token comes in a header, so that a stranger's file is never read.
        const denied = 'Only a player seated at this table can send a voice note.';
        const { seat } = activeHumanSeat(t, bearer, denied);
        limit('voice', seatVisitor(catalog, t.table_id, seat));
        const mine = `${t.table_id}/${seat}`;
        const busy = (error: string) => new HttpError(503, error, { retryAfter: 5 });
        if ((notesInHand.get(mine) ?? 0) >= NOTES_IN_HAND_A_SEAT) throw new HttpError(429, 'Your last voice notes are still being sent. Try again in a moment.', { retryAfter: 5 });
        if ([...notesInHand.values()].reduce((a, n) => a + n, 0) >= MOST_NOTES_IN_HAND) throw busy('Too many voice notes are being sent just now. Try again in a moment.');
        notesInHand.set(mine, (notesInHand.get(mine) ?? 0) + 1);
        const began = Date.now();
        try {
          // Before the recording is read: whether this host takes any, and who is talking, so that a player forgotten meanwhile isn't heard.
          const start = await ctx.room(t.table_id, 'voicestart', { seat });
          if (start.status !== 200) return send(start.status, start.body);
          const unreadable = () => new HttpError(400, 'That voice note could not be read. Record it again.');
          const body = await readBody(req, MOST_RECORDING + 10_000, UPLOAD_MS);
          const form = await new Response(new Uint8Array(body), { headers: { 'content-type': req.headers.get('content-type') ?? '' } }).formData().catch(() => { throw unreadable(); });
          const note = readNote(form.get('note'));
          const file = form.get('file') as string | Blob | null;
          if (!note || !file || typeof file === 'string') throw unreadable();
          const bytes = Buffer.from(await file.arrayBuffer());
          const type = audioType(bytes);
          if (!type) throw new HttpError(415, 'That is not a kind of recording this table takes.');
          if (isTooBig(bytes, type)) throw new HttpError(413, 'That voice note is too long. Keep it under 30 seconds.');
          activeHumanSeat(table(t.table_id), bearer, denied); // the seat may have changed hands while the file came in
          catalog.noteRecording(t.table_id, began);
          try {
            const r = await ctx.room(t.table_id, 'voice', { seat, talker: start.body.talker, note, type, base64: bytes.toString('base64') });
            return send(r.status, r.body);
          } finally {
            catalog.noteRecording(t.table_id, began); // a sweep while it was written out found no recording, and took the first one back
          }
        } finally {
          const left = notesInHand.get(mine)! - 1;
          if (left) notesInHand.set(mine, left);
          else notesInHand.delete(mine);
        }
      }
      case 'GET tables/:id/voice/:id': {
        const t = table(parts[1]);
        liveVersion(t.version_id);
        const { seat } = activeHumanSeat(t, bearer, 'Only a player seated at this table can hear its voice notes.');
        const r = await ctx.room(t.table_id, 'recording', { id: parts[3], seat });
        return r.status === 200 ? recordingResponse(r.body.type, r.body.base64) : send(r.status, r.body);
      }
      case 'POST tables/:id/block': {
        const t = table(parts[1]);
        const { token: seatToken, seat: target, testerId: rawTesterId } = await readJson(req, 10_000);
        const { seat } = activeHumanSeat(t, seatToken, 'Only a player seated at this table can block someone at it.');
        const testerId = readTesterId(rawTesterId);
        if (!testerId) throw new HttpError(400, 'Send the testerId this browser joins tables with.');
        const info = typeof target === 'string' ? catalog.seatInfoBySeat(t.table_id, target) : undefined;
        if (!info) throw new HttpError(404, 'No player has that seat.');
        const blocked = catalog.players.blockIdentity(t.table_id, target);
        const mine = catalog.players.identities(testerId);
        if (target === seat || (blocked && (mine.includes(blocked.id) || blocked.browser === testerId))) throw new HttpError(400, 'That seat is yours.');
        if (!blocked) throw new HttpError(409, 'This player can’t be blocked. You can still mute them.');
        limit('blocks', { browser: testerId, link: t.link_token });
        const by = catalog.players.isLinked(t.table_id, seat) ? catalog.players.blockIdentity(t.table_id, seat)!.id : testerId;
        const id = catalog.block(by, blocked.id, info.nickname, token(), blocked.browser);
        // No match may start with both of them, here or wherever else they wait together, so the one who blocked moves on.
        let released = false;
        for (const waits of catalog.waitsAt(testerId)) {
          const own = keptApart(waits, testerId) && catalog.seatOf(testerId, waits.table_id);
          if (!own || isBotSeat(waits, own.seat)) continue;
          const gaveUp = await giveUpSeat(waits.table_id, own.seat, own.joined, 'You blocked someone at this table.')
            .catch((e) => log('room-unreachable', { request, table: waits.table_id, op: 'leave', ...fault(e) })); // the block stands, and the next press asks again
          if (gaveUp && waits.table_id === t.table_id) released = true;
        }
        return send(200, { id, seat: target, ...(released ? { released } : {}) });
      }
      case 'GET blocks': {
        if (!asking) throw new HttpError(400, `Send ${TESTER_HEADER}, the id this browser joins tables with.`);
        return send(200, { blocks: catalog.blocksBy(asking).map((b) => ({ id: b.block_id, nickname: b.nickname, created: b.created })) });
      }
      case 'DELETE blocks/:id': {
        if (!asking || !catalog.unblock(asking, parts[1])) throw new HttpError(404, 'No such block.');
        return send(200, { id: parts[1], removed: true });
      }
      case 'POST tables/:id/message-reports': {
        const t = table(parts[1]);
        const { token: seatToken, messageId } = await readJson(req, 10_000);
        const { seat } = activeHumanSeat(t, seatToken, 'Only a player seated at this table can report a message.');
        if (typeof messageId !== 'string' || !messageId || messageId.length > 128) throw new HttpError(400, 'Choose the message to report.');
        if (catalog.messageReportCountForSeat(t.table_id, seat, Date.now() - REPORT_WINDOW_MS) >= REPORT_RATE_LIMIT)
          throw new HttpError(429, `You have sent ${REPORT_RATE_LIMIT} reports for this table recently. Please wait before sending another.`, { retryAfter: REPORT_WINDOW_MS / 1000 });
        limit('reports', seatVisitor(catalog, t.table_id, seat));
        const r = await ctx.room(t.table_id, 'chatcontext', { id: messageId, by: seat });
        if (r.status !== 200) throw new HttpError(r.status, r.body?.error ?? 'That message could not be reported.');
        const messages = r.body.messages as ChatMessage[];
        const reported = messages.at(-1)!.seat;
        if (reported === seat) throw new HttpError(400, 'That message is yours.');
        catalog.addMessageReport({ table_id: t.table_id, seat, reported_seat: reported, message_id: messageId, messages: JSON.stringify(messages), seq: r.body.seq, recording: r.body.recording });
        return send(201, { messageId, sent: messages.length });
      }
      case 'GET message-reports': {
        admin();
        const before = url.searchParams.get('before');
        if (before !== null && !/^\d{1,15}$/.test(before)) throw new HttpError(400, 'before must be a report id.');
        const names = (tableId: string) => Object.fromEntries(catalog.seatsAt(tableId).map((s) => [s.seat, s.nickname]));
        return send(200, {
          reports: catalog.messageReports(before === null ? undefined : Number(before)).map((r) => ({
            id: r.id, tableId: r.table_id, by: r.seat, reported: r.reported_seat, messageId: r.message_id, messages: JSON.parse(r.messages), seatNames: names(r.table_id), seq: r.seq, submitted: r.submitted, recorded: !!r.recorded,
          })),
        });
      }
      case 'GET message-reports/:id/recording': {
        admin();
        const kept = /^\d{1,15}$/.test(parts[1]) ? catalog.reportedRecording(Number(parts[1])) : null;
        if (!kept) throw new HttpError(404, 'That report has no recording.');
        const at = kept.indexOf(',');
        return recordingResponse(kept.slice(0, at), kept.slice(at + 1));
      }
      case 'POST tables/:id/leave': {
        const t = table(parts[1]);
        liveVersion(t.version_id);
        const { token: seatToken } = await readJson(req, 10_000);
        const { seat } = activeHumanSeat(t, seatToken, 'Only a player seated at this table can leave it.');
        const r = await ctx.room(t.table_id, 'leave', { seat });
        if (r.status === 200 && !r.body.released) convertSeatToBot(t.table_id, seat); // a released seat is open again
        return send(r.status, r.body);
      }
      case 'POST tables/:id/expel': {
        const t = table(parts[1]);
        liveVersion(t.version_id);
        const { token: seatToken, seat: targetSeat } = await readJson(req, 10_000);
        const { seat: by } = activeHumanSeat(t, seatToken, 'Only a player seated at this table can expel a timed-out opponent.');
        if (typeof targetSeat !== 'string' || !targetSeat) throw new HttpError(400, 'Choose the seat to expel.');
        const r = await ctx.room(t.table_id, 'expel', { by, seat: targetSeat });
        if (r.status === 200) convertSeatToBot(t.table_id, targetSeat);
        return send(r.status, r.body);
      }
      case 'POST tables/:id/reclaim-token': {
        const t = table(parts[1]);
        liveVersion(t.version_id);
        const body = await readJson(req, 10_000);
        const seatToken = typeof body.token === 'string' ? body.token : bearer;
        const denied = 'Only a player seated at this table can create a seat recovery link.';
        limit('recovery', seatVisitor(catalog, t.table_id, activeHumanSeat(t, seatToken, denied).seat));
        await settleSeats(t.table_id);
        const { seat } = activeHumanSeat(table(t.table_id), seatToken, denied);
        if (catalog.players.isLinked(t.table_id, seat)) throw new HttpError(409, 'This seat is in your account. Sign in on the other device to open it there.', { code: 'SEAT_LINKED' });
        const now = Date.now();
        const expiresAt = now + RECLAIM_TTL_MS;
        const reclaimToken = token();
        const code = makeRecoveryCode();
        catalog.addReclaimToken({
          token_hash: sha256(reclaimToken).toString('hex'),
          code_hash: sha256(normalizeCode(code)).toString('hex'),
          table_id: t.table_id,
          seat,
          expires: expiresAt,
          now,
        });
        const reclaimUrl = `${ctx.shellUrl}/t/${encodeURIComponent(t.table_id)}?seat=${encodeURIComponent(reclaimToken)}`;
        return send(200, { seat, reclaimToken, code, reclaimUrl, expiresAt });
      }
      case 'POST tables/:id/reclaim': {
        const t = table(parts[1]);
        liveVersion(t.version_id);
        const body = await readJson(req, 10_000);
        const rawToken = typeof body.token === 'string' ? body.token.trim() : '';
        const rawCode = typeof body.code === 'string' ? normalizeCode(body.code) : '';
        if (!rawToken && !rawCode) throw new HttpError(400, 'Send a seat recovery token or 6-character code.');
        await settleSeats(t.table_id); // before the guesses are counted, so guesses sent together can't slip past the limit
        const now = Date.now();
        // Only a short code can be guessed; a link's token can't, so nobody's guesses may block it.
        if (!rawToken && catalog.reclaimAttemptCount(t.table_id, now - RECLAIM_WINDOW_MS) >= RECLAIM_RATE_LIMIT)
          throw new HttpError(429, 'Too many failed seat recovery attempts for this table. Please wait before trying again.', { retryAfter: RECLAIM_WINDOW_MS / 1000 });
        const visitor = { browser: readTesterId(body.testerId), link: t.link_token };
        if (!rawToken) limit('recovery', visitor);
        const hash = sha256(rawToken || rawCode).toString('hex');
        const kind = rawToken ? 'token' : 'code';
        const redeemed = catalog.redeemReclaimToken(t.table_id, hash, kind, now, token(), visitor.browser);
        if (!redeemed) {
          if (rawToken) limit('recovery', visitor);
          else catalog.recordReclaimAttempt(t.table_id, now, RECLAIM_WINDOW_MS);
          throw new HttpError(403, 'That seat recovery link or code is invalid, already used, or expired.');
        }
        catalog.deletePushSubscriptionsForSeat(t.table_id, redeemed.seat);
        await ctx.room(t.table_id, 'disconnect', { seat: redeemed.seat });
        return send(200, { seat: redeemed.seat, token: redeemed.token, nickname: redeemed.nickname });
      }
      case 'POST tables/:id/seats/:seat/reissue': {
        const t = table(parts[1]);
        liveVersion(t.version_id);
        const targetSeat = parts[3];
        const body = await readJson(req, 10_000);
        const hostToken = typeof body.token === 'string' ? body.token : bearer;
        const check = () => {
          const now = table(t.table_id);
          // The first seat there is a stranger's, who would get the other player's seat, and in a card game their hand.
          if (now.visibility !== 'private') throw new HttpError(403, 'At a public table, only the player can get their seat back.', { code: 'PUBLIC_TABLE' });
          const { seat: callerSeat } = activeHumanSeat(now, hostToken, 'Only the table host (first seat) can reissue a seat link.');
          if (callerSeat !== 's0') throw new HttpError(403, 'Only the table host (first seat) can reissue a seat link.');
          if (isBotSeat(now, targetSeat)) throw new HttpError(400, 'Bot seats do not have a player recovery link.');
          const info = catalog.seatInfoBySeat(t.table_id, targetSeat);
          if (!info) throw new HttpError(404, 'That seat is not occupied.');
          // Or the host of a table could take a signed-in player's hand.
          if (catalog.players.isLinked(t.table_id, targetSeat)) throw new HttpError(409, 'This player gets their seat back by signing in.', { code: 'SEAT_LINKED' });
          return info;
        };
        check();
        limit('recovery', seatVisitor(catalog, t.table_id, 's0'));
        await settleSeats(t.table_id); // the caller's own seat may be a bot's by now
        const info = check();
        const now = Date.now();
        const expiresAt = now + RECLAIM_TTL_MS;
        const reclaimToken = token();
        const code = makeRecoveryCode();
        catalog.addReclaimToken({
          token_hash: sha256(reclaimToken).toString('hex'),
          code_hash: sha256(normalizeCode(code)).toString('hex'),
          table_id: t.table_id,
          seat: targetSeat,
          expires: expiresAt,
          now,
        }, token());
        catalog.deletePushSubscriptionsForSeat(t.table_id, targetSeat);
        await ctx.room(t.table_id, 'disconnect', { seat: targetSeat, passedOn: true });
        const reclaimUrl = `${ctx.shellUrl}/t/${encodeURIComponent(t.table_id)}?seat=${encodeURIComponent(reclaimToken)}`;
        return send(200, { seat: targetSeat, nickname: info.nickname, reclaimToken, code, reclaimUrl, expiresAt });
      }
      case 'POST tables/:id/ballot': {
        const t = table(parts[1]);
        liveVersion(t.version_id);
        const { key, votes } = await readJson(req, 10_000);
        if (typeof key !== 'string' || !Array.isArray(votes) || !votes.length || votes.length > t.seats)
          throw new HttpError(400, 'Send the current ballot key and one choice per voting seat.');
        const entries = votes.map(v => {
          if (!v || typeof v.token !== 'string' || !Number.isSafeInteger(v.choice) || v.choice < 0)
            throw new HttpError(400, 'Each ballot needs a seat token and a choice.');
          const { seat } = activeHumanSeat(t, v.token, 'A ballot seat is not authorised at this table.');
          return { seat, choice: v.choice as number };
        });
        const r = await ctx.room(t.table_id, 'ballot', { key, entries });
        return send(r.status, r.body);
      }
      case 'POST tables/:id/abandon': {
        const t = table(parts[1]);
        liveVersion(t.version_id);
        const { token: seatToken } = await readJson(req, 10_000);
        const { seat } = activeHumanSeat(t, seatToken, 'Only a player seated at this table can abandon it.');
        const r = await ctx.room(t.table_id, 'abandon', { seat });
        if (r.status === 200 && !r.body.released) convertSeatToBot(t.table_id, seat);
        return send(r.status, r.body);
      }
      case 'POST tables/:id/forget': {
        // Works at any table, whatever became of its game version.
        const t = table(parts[1]);
        const body = await readJson(req, 10_000);
        const seatToken = typeof body.token === 'string' ? body.token : bearer;
        const seat = seatToken ? catalog.seatFor(t.table_id, seatToken) : undefined;
        if (!seat) throw new HttpError(403, 'Only a player seated at this table can remove their name and chat from it.');
        limit('forgets', seatVisitor(catalog, t.table_id, seat));
        catalog.noteHidden(t.table_id, Date.now());
        const r = await roomOrUndo(t.table_id, 'forget', { seat }, () => {});
        if (r.status !== 200) throw new HttpError(503, 'The table could not be reached. Please try again shortly.');
        catalog.noteHidden(t.table_id, Date.now());
        return send(200, { seat, name: seatLabel(seat), messages: r.body.messages, ...catalog.forgetSeat(t.table_id, seat) });
      }
      case 'GET push/vapid-public-key': {
        const vapid = await ensureVapidKeys(catalog, ctx.push);
        return send(200, { publicKey: vapid.publicKey });
      }
      case 'PUT tables/:id/push-subscription':
      case 'POST tables/:id/push-subscription': {
        const t = table(parts[1]);
        liveVersion(t.version_id);
        const body = await readJson(req, 10_000);
        const seatToken = typeof body.token === 'string' ? body.token : bearer;
        const { seat, deviceId } = (typeof seatToken === 'string' && catalog.players.holder(t.table_id, seatToken)) || {};
        if (!seat) throw new HttpError(403, 'Only a player seated at this table can subscribe to push alerts.');
        const validated = validatePushSubscription(body.subscription);
        if (!validated.ok) throw new HttpError(400, validated.error);
        const warnLowTime = body.warnLowTime !== false;
        const saved = catalog.upsertPushSubscription({
          table_id: t.table_id,
          seat,
          endpoint: validated.value.endpoint,
          p256dh: validated.value.keys.p256dh,
          auth: validated.value.keys.auth,
          warn_low_time: warnLowTime,
          device_id: deviceId,
        }, MAX_PUSH_SUBSCRIPTIONS_PER_SEAT);
        if (!saved) {
          throw new HttpError(429, `Each seat can have at most ${MAX_PUSH_SUBSCRIPTIONS_PER_SEAT} push subscriptions at a table. Remove an older device before adding another.`);
        }
        return send(200, { ok: true, tableId: t.table_id, seat, warnLowTime });
      }
      case 'DELETE tables/:id/push-subscription': {
        const t = table(parts[1]);
        const body = await readJson(req, 10_000);
        const seatToken = typeof body.token === 'string' ? body.token : bearer;
        const { seat, deviceId } = (typeof seatToken === 'string' && catalog.players.holder(t.table_id, seatToken)) || {};
        if (!seat) throw new HttpError(403, 'Only a player seated at this table can remove push alerts.');
        const endpoint = typeof body.endpoint === 'string' && body.endpoint.trim() ? body.endpoint.trim() : undefined;
        const deleted = catalog.deletePushSubscription(t.table_id, seat, endpoint, deviceId);
        return send(200, { ok: true, deleted });
      }
      case 'POST tables/:id/push-test': {
        const t = table(parts[1]);
        liveVersion(t.version_id);
        const body = await readJson(req, 10_000);
        const seatToken = typeof body.token === 'string' ? body.token : bearer;
        const seat = typeof seatToken === 'string' ? catalog.seatFor(t.table_id, seatToken) : undefined;
        if (!seat) throw new HttpError(403, 'Only a player seated at this table can send a test alert.');
        const endpoint = typeof body.endpoint === 'string' && body.endpoint.trim() ? body.endpoint.trim() : undefined;
        const result = await dispatchPushForTable(catalog, {
          tableId: t.table_id,
          seats: [seat],
          kind: 'test',
          endpointFilter: endpoint,
          runtime: ctx.push,
        });
        return send(200, { ok: true, ...result });
      }
      case 'GET tables/:id/public-frame': {
        const t = table(parts[1]);
        liveVersion(t.version_id);
        const afterSeq = url.searchParams.get('afterSeq');
        const op = afterSeq !== null ? `spectate?afterSeq=${encodeURIComponent(afterSeq)}` : 'spectate';
        const r = await ctx.room(t.table_id, op);
        return send(r.status, r.body);
      }
      case 'GET tables/:id/log':
      case 'GET tables/:id/replay': {
        const t = table(parts[1]);
        // A revoked version's logs and replays stop being served; its bundle is kept, and only the admin reaches them (ticket 66).
        const revoked = catalog.version(t.version_id)?.revoked;
        if (revoked && !isAdmin) throw new HttpError(410, `This game version was withdrawn: ${revoked}`);
        const r = await ctx.room(t.table_id, parts[2]);
        return send(r.status, r.body);
      }
      case 'GET tables/:id/replay/frame': {
        const t = table(parts[1]);
        const revoked = catalog.version(t.version_id)?.revoked;
        if (revoked && !isAdmin) throw new HttpError(410, `This game version was withdrawn: ${revoked}`);
        const qs = new URLSearchParams();
        const move = url.searchParams.get('move');
        if (move !== null) qs.set('move', move);
        const seat = url.searchParams.get('seat');
        if (seat !== null) qs.set('seat', seat);
        const suffix = qs.toString();
        const r = await ctx.room(t.table_id, suffix ? `replayframe?${suffix}` : 'replayframe');
        return send(r.status, r.body);
      }
      case 'POST tables/:id/feedback': {
        const t = table(parts[1]);
        const { token: seatToken, rating, comment } = await readJson(req, 10_000);
        const { seat } = activeHumanSeat(t, seatToken, 'Only a player seated at this table can rate it.');
        if (!Number.isInteger(rating) || rating < 1 || rating > 5) throw new HttpError(400, 'Give a rating from 1 to 5.');
        if (comment !== undefined && comment !== null && typeof comment !== 'string') throw new HttpError(400, 'A comment must be text.');
        const text = typeof comment === 'string' ? comment.trim() : '';
        if (text.length > 1000) throw new HttpError(400, 'Keep the comment to 1,000 characters.');
        if (t.ended === null) throw new HttpError(409, 'This match has not finished, so it cannot be rated yet.');
        limit('feedback', seatVisitor(catalog, t.table_id, seat));
        if (!catalog.addFeedback({ table_id: t.table_id, seat, rating, comment: text || null })) throw new HttpError(409, 'You have already rated this match.');
        return send(201, { seat, rating });
      }
      case 'POST tables/:id/reports': {
        const t = table(parts[1]);
        const { token: seatToken, category, note, seq } = await readJson(req, 10_000);
        const { seat } = activeHumanSeat(t, seatToken, 'Only a player seated at this table can report an issue.');
        const cat = typeof category === 'string' && REPORT_CATEGORIES.has(category) ? category : null;
        if (!cat) throw new HttpError(400, 'Choose an issue category: rules, display, softlock, or other.');
        if (typeof note !== 'string' || !note.trim()) throw new HttpError(400, 'Describe the issue you hit.');
        const text = note.trim();
        if (text.length > 1000) throw new HttpError(400, 'Keep the report note to 1,000 characters.');
        if (seq !== undefined && seq !== null && (!Number.isInteger(seq) || seq < 0))
          throw new HttpError(400, 'seq must be a whole number, 0 or more.');
        const now = Date.now();
        if (catalog.issueReportCountForSeat(t.table_id, seat, now - REPORT_WINDOW_MS) >= REPORT_RATE_LIMIT)
          throw new HttpError(429, `You have sent ${REPORT_RATE_LIMIT} reports for this table recently. Please wait before sending another.`, { retryAfter: REPORT_WINDOW_MS / 1000 });
        limit('reports', seatVisitor(catalog, t.table_id, seat));
        const moveSeq = typeof seq === 'number' ? seq : t.moves;
        const saved = catalog.addIssueReport({ table_id: t.table_id, seat, category: cat, note: text, seq: moveSeq, submitted: now });
        return send(201, { id: saved.id, tableId: t.table_id, seat, category: cat, seq: moveSeq, submitted: saved.submitted });
      }
      case 'POST designers': {
        // The host admin issues a Designer's publish token by hand (ticket 63). The token is shown once; only its hash is kept.
        admin();
        const { name } = await readJson(req, 10_000);
        if (typeof name !== 'string' || !name.trim()) throw new HttpError(400, 'Give the Designer a name.');
        const designerId = token();
        const secret = randomBytes(32).toString('hex');
        catalog.addDesigner(designerId, name.trim().slice(0, 100), sha256(secret).toString('hex'));
        return send(201, { designerId, token: secret });
      }
      case 'GET health': {
        const { fresh, answer } = checkHealth(ctx, request);
        if (!fresh) repeats.add(seen);
        const health = await answer;
        return send(health.ok ? 200 : 503, health);
      }
      case 'GET status': {
        // For a deploy to check: the host must speak every protocol its unrevoked bundles declare (ticket 66).
        admin();
        const live = catalog.liveProtocols();
        return send(200, { protocols: { spoken: HOST_PROTOCOL_VERSIONS, live, missing: live.filter((p) => !HOST_PROTOCOL_VERSIONS.includes(p)) }, monthlyTables: { limit: monthlyTableLimit(), started: catalog.tablesSince(monthStart()) }, testersPerLink: testerLimit(), rates: rateLimits(catalog), keepDays: keepDays(catalog), lastSweep: lastSweep(catalog), counters: countersByDay(catalog) });
      }
      case 'POST limits': {
        admin();
        const { monthlyTables, testersPerLink, rates, keepDays: days } = await readJson(req, 10_000);
        if (monthlyTables === undefined && testersPerLink === undefined && rates === undefined && days === undefined) throw new HttpError(400, 'Set monthlyTables, testersPerLink, rates or keepDays.');
        for (const [name, value] of Object.entries({ monthlyTables, testersPerLink }))
          if (value !== undefined && (!Number.isSafeInteger(value) || value < 0)) throw new HttpError(400, `${name} must be a whole number, 0 or more.`);
        const problem = (rates === undefined ? null : rateLimitsProblem(rates)) ?? (days === undefined ? null : keepDaysProblem(days));
        if (problem) throw new HttpError(400, problem);
        if (monthlyTables !== undefined) catalog.setSetting('monthly_table_limit', String(monthlyTables));
        if (testersPerLink !== undefined) catalog.setSetting('testers_per_link', String(testersPerLink));
        if (rates !== undefined) setRateLimits(catalog, rates);
        if (days !== undefined) setKeepDays(catalog, days);
        return send(200, { monthlyTables: monthlyTableLimit(), testersPerLink: testerLimit(), rates: rateLimits(catalog), keepDays: keepDays(catalog) });
      }
      case 'POST designers/:id/withdraw': {
        admin();
        if (!catalog.withdrawDesigner(parts[1])) throw new HttpError(404, 'No such Designer, or their token is already withdrawn.');
        return send(200, { designerId: parts[1], withdrawn: true });
      }
      case 'GET games/:id/analytics': {
        // The private link is the creator's credential in Phase 1 (ADR 0003 (c)); anything else looks like no game.
        const game = bearer ? catalog.gameByLink(bearer) : undefined;
        if (!game || game.game_id !== parts[1]) throw new HttpError(404, 'No such game.');
        const now = Date.now();
        const versions = catalog.versionsOf(game.game_id);
        return send(200, {
          gameId: game.game_id,
          name: catalog.version(game.latest)!.name,
          ...quotaFor(game.link_token),
          versions: gameAnalytics(catalog, game.game_id, versions, now, ctx.analyticsStaleMs),
        });
      }
      case 'POST waitlist': {
        const { contact: rawContact, tier, testerId } = await readJson(req, 10_000);
        const contact = typeof rawContact === 'string' ? rawContact.trim().toLowerCase() : '';
        if (!contact || contact.length > 254 || !EMAIL.test(contact))
          throw new HttpError(400, 'Enter a valid email address to join the waitlist.');
        if (typeof tier !== 'string' || !WAITLIST_TIERS.has(tier))
          throw new HttpError(400, 'Choose Creator Pro or Host Pass.');
        limit('waitlist', { browser: readTesterId(testerId) });
        const outcome = catalog.addWaitlist(
          { contact, tier: tier as 'creator_pro' | 'host_pass' },
          { maxRows: WAITLIST_MAX_ROWS, rateLimit: hosted ? Infinity : WAITLIST_RATE_LIMIT, windowMs: WAITLIST_WINDOW_MS },
        );
        if (outcome === 'rate_limited')
          throw new HttpError(429, 'Too many waitlist signups recently. Please try again later.', { retryAfter: WAITLIST_WINDOW_MS / 1000 });
        if (outcome === 'full')
          throw new HttpError(503, 'The waitlist is currently full. Please try again later.');
        return send(201, { ok: true, tier });
      }
      case 'GET qr': {
        const data = url.searchParams.get('data') ?? '';
        if (!data || data.length > 2000) throw new HttpError(400, 'Give ?data=<text>, at most 2000 characters.');
        return new Response(await QRCode.toString(data, { type: 'svg', margin: 1 }), { headers: { 'content-type': 'image/svg+xml', 'cache-control': 'no-store' } });
      }
      default:
        // Includes GET games: Phase 1 has no public index, so unlisted links stay unlisted.
        throw new HttpError(404, 'No such API route.');
    }
  } catch (e) {
    if (e instanceof HttpError) {
      const payload: Record<string, unknown> = { error: e.message };
      if (e.code) seen.reason = payload.code = e.code;
      if (e.resetsAt) payload.resetsAt = e.resetsAt;
      if (e.openTableId) payload.openTableId = e.openTableId;
      return send(e.status, payload, e.retryAfter ? { 'retry-after': String(e.retryAfter) } : {});
    }
    log('internal-error', { request, route: seen.route, table: seen.table, ...fault(e) });
    return send(500, { error: 'The runtime hit an internal error.' });
  }
}

/** Protect all tables, including games whose views only start redacting later.
 * A fresh server-only key per table means even identical public inputs are unlinkable.
 * Persist only the derived seed for the authorised replay. */
export function hashSeed(input: string, key: Uint8Array = randomBytes(32)): string {
  return createHmac('sha256', key).update(input).digest('hex');
}
