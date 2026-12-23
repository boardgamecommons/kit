// A table on this device: one person and bots, with no host. It answers the same API paths and speaks the same socket
// messages as a host's MatchRoom (packages/runtime/src/worker), so the rest of the shell treats both alike.
//
// The player's own browser holds the whole state, other hands included. That is fine for one person playing alone, and it
// is why such a table takes no other player, has no link, and can never move to a host.
import { act, changedOptions, frameFor, resolveOptions, startMatch, stateHash } from '@boardgamecommons/core';
import type { BotDifficulty, ClientMessage, GameEvent, Json, MatchRecord, OptionValues, SeatId, ServerMessage, Status } from '@boardgamecommons/core';
import { createRoomReplay, passedFrame, playBotsInSteps, type RoomReplay } from '@boardgamecommons/core/room';
import { api, markStorageFailed, removeSeat, saveSeat, seats as savedSeats, type ApiError } from '../store.ts';
import type { TableInfo } from '../table.tsx';
import { mustRead, readAll, remove, write } from './db.ts';
import { dropOldGames, gameFor, gameOf, keepFiles, type LocalGame } from './games.ts';
import { gamePage, serveFiles } from './page.ts';
import { rulesHost } from './rules.ts';

export const LOCAL = 'local-';
export const isLocal = (tableId: string) => tableId.startsWith(LOCAL);
/** Stands where a seat token would. It opens nothing: a table here is reachable only from this browser. */
const TOKEN = 'local';

type LocalTable = {
  tableId: string;
  linkToken: string;
  gameName: string;
  nickname: string;
  rec: MatchRecord;
  created: number;
  saved: number;
  outcome?: { winners: SeatId[]; scores?: Record<SeatId, number> };
  ended?: number;
  rematchTableId?: string;
  /** Why the version was withdrawn, once the host has said so. */
  withdrawn?: string;
};

const GONE = 'This table is not on this device.';
/** As on a host: a game whose bots never yield stops there. */
const MAX_BOT_MOVES = 5000;

/** The part of a table's id that people see. */
export const shortId = (tableId: string) => (isLocal(tableId) ? tableId.slice(LOCAL.length) : tableId).slice(0, 6);

const you = (rec: MatchRecord) => rec.seats.find((s) => !rec.bots.includes(s))!;
const newId = () => LOCAL + [...crypto.getRandomValues(new Uint8Array(12))].map((b) => b.toString(16).padStart(2, '0')).join('');
/** False when the table only lives until this page closes. */
async function save(t: LocalTable): Promise<boolean> {
  const safe = await write('tables', t.tableId, { ...t, saved: Date.now() });
  if (!safe) markStorageFailed();
  return safe;
}
const seatNames = (t: LocalTable) => ({ [you(t.rec)]: t.nickname });

// One job at a time per table, in every tab: what is stored is the truth, and each job reads it afresh.
const queues = new Map<string, Promise<unknown>>();
function job<T>(tableId: string, work: () => Promise<T>): Promise<T> {
  if (navigator.locks) return navigator.locks.request(`bgc:${tableId}`, work) as Promise<T>;
  const p = (queues.get(tableId) ?? Promise.resolve()).then(work);
  queues.set(tableId, p.catch(() => {}));
  return p;
}

const sockets = new Map<string, Set<LocalSocket>>();
// The Platform also loads this module on its server, which has no page and no other tabs.
const channel = typeof document === 'object' && typeof BroadcastChannel === 'function' ? new BroadcastChannel('bgc:local') : null;
if (channel) channel.onmessage = ({ data: tableId }) => {
  if (sockets.get(tableId)?.size) void job(tableId, () => tell(tableId)).catch(() => {});
};

/** What a socket hears about a table as it stands, and whether it then closes. */
async function news(tableId: string): Promise<{ messages: ServerMessage[]; close?: boolean }> {
  const t = await mustRead<LocalTable>('tables', tableId);
  if (!t) return { messages: [], close: true };
  if (t.withdrawn) return { messages: [{ t: 'revoked', reason: t.withdrawn, kind: 'withdrawn' }], close: true };
  const game = await gameOf(t.rec.version);
  if (!game) return { messages: [{ t: 'error', error: 'This game is not on this device any more.' }] };
  const frame = await frameFor(rulesHost(game), t.rec, you(t.rec), { seatNames: seatNames(t) });
  return { messages: [{ t: 'frame', frame }, ...(t.rematchTableId ? [{ t: 'rematch', tableId: t.rematchTableId, initiatedBy: t.nickname } as const] : [])] };
}

/** Tells this tab's sockets how the table stands. */
async function tell(tableId: string) {
  const open = sockets.get(tableId);
  if (!open?.size) return;
  const { messages, close } = await news(tableId);
  for (const s of [...open]) {
    for (const m of messages) s.hear(m);
    if (close) s.shut(4410);
  }
}

/** Tells this tab's sockets of the moves since `from`, a step at a time, so the page can show each in turn. */
async function tellMoves(game: LocalGame, t: LocalTable, from: number, steps: MatchRecord[]) {
  for (const rec of steps) {
    const open = sockets.get(t.tableId);
    if (!open?.size) return;
    const made = await frameFor(rulesHost(game), rec, you(rec), { seatNames: seatNames(t), logAfterSeq: from });
    const frame = made.activeSeats.some((s) => rec.bots.includes(s)) ? passedFrame(made) : made;
    for (const s of [...open]) s.hear({ t: 'frame', frame, logFromSeq: from });
    from = rec.seq;
  }
}

/** Bots move until the player must. One whose rules fail stalls the table rather than losing the player's move. Returns the
 * match after each of their moves. */
async function bots(game: LocalGame, t: LocalTable, status?: Status): Promise<MatchRecord[]> {
  let settled: { rec: MatchRecord; status?: Status; steps: MatchRecord[] };
  try {
    settled = await playBotsInSteps(rulesHost(game), t.rec, MAX_BOT_MOVES, status);
  } catch (e) {
    console.error(`bots stalled at move ${t.rec.seq}: ${(e as Error).message}`);
    return [];
  }
  const outcome = settled.status?.outcome;
  if (settled.rec === t.rec && !outcome === !t.ended) return [];
  await save({ ...t, rec: settled.rec, ...(outcome ? { outcome, ended: t.ended ?? Date.now() } : {}) });
  return settled.steps.slice(1);
}

/** One message from the player's seat. Returns only what that socket alone should hear. */
async function handle(tableId: string, msg: ClientMessage): Promise<ServerMessage | null> {
  const clientMoveId = msg?.t === 'move' && typeof msg.clientMoveId === 'string' ? msg.clientMoveId : undefined;
  if (msg?.t === 'sync') {
    await tell(tableId);
    return null;
  }
  if (msg?.t !== 'move' && msg?.t !== 'undo') return { t: 'error', error: 'This table has no other players.' };
  try {
    const t = await mustRead<LocalTable>('tables', tableId);
    const game = t && (await gameOf(t.rec.version));
    if (!t || !game || t.withdrawn) {
      await tell(tableId);
      return null;
    }
    const res = await act(rulesHost(game), t.rec, you(t.rec), msg.t === 'undo' ? { kind: 'undo' } : { kind: 'move', move: msg.move as Json, clientMoveId });
    if (!res.ok) return { t: 'error', error: res.error, clientMoveId };
    if (!res.duplicate) {
      const next = { ...t, rec: res.rec };
      await save(next); // the move is safe before the bots think about it
      if (msg.t === 'move') await tellMoves(game, t, t.rec.seq, [res.rec]);
      const steps = await bots(game, next);
      channel?.postMessage(tableId);
      if (msg.t === 'move' && steps.length) {
        await tellMoves(game, t, res.rec.seq, steps);
        return null;
      }
    }
    await tell(tableId);
    return null;
  } catch (e) {
    return { t: 'error', error: (e as Error).message, clientMoveId };
  }
}

/** The parts of a WebSocket the shell uses. */
export type TableSocket = {
  readonly readyState: number;
  onopen: (() => void) | null;
  onmessage: ((e: { data: string }) => void) | null;
  onclose: ((e: { code: number }) => void) | null;
  send(data: string): void;
  close(): void;
};

/** Stands in for the WebSocket to a room. */
export class LocalSocket implements TableSocket {
  readyState: number = WebSocket.CONNECTING;
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onclose: ((e: { code: number }) => void) | null = null;
  private tableId: string;

  constructor(tableId: string) {
    this.tableId = tableId;
    const open = sockets.get(tableId) ?? new Set();
    sockets.set(tableId, open.add(this));
    void this.start();
  }

  private async start() {
    try {
      await job(this.tableId, async () => {
        const t = await mustRead<LocalTable>('tables', this.tableId);
        const game = t && (await gameOf(t.rec.version));
        if (this.readyState !== WebSocket.CONNECTING) return;
        this.readyState = WebSocket.OPEN;
        this.onopen?.();
        // The page may have closed while the bots were thinking, or before they began.
        if (t && game && !t.ended && !t.withdrawn) await bots(game, t);
        const { messages, close } = await news(this.tableId);
        for (const m of messages) this.hear(m);
        if (close) this.shut(messages.length ? 4410 : 1011);
        if (t && game) lookAfter(t, game);
      });
    } catch (e) {
      this.hear({ t: 'error', error: (e as Error).message });
      this.shut(1011);
    }
  }

  send(data: string) {
    if (this.readyState !== WebSocket.OPEN) return;
    void job(this.tableId, () => handle(this.tableId, JSON.parse(data))).then((answer) => answer && this.hear(answer));
  }

  hear(msg: ServerMessage) {
    if (this.readyState === WebSocket.OPEN) this.onmessage?.({ data: JSON.stringify(msg) });
  }

  /** The table ends the connection. */
  shut(code: number) {
    if (this.readyState >= WebSocket.CLOSING) return;
    this.close();
    this.onclose?.({ code });
  }

  /** The page ends the connection. */
  close() {
    this.readyState = WebSocket.CLOSED;
    sockets.get(this.tableId)?.delete(this);
  }
}

const looked = new Set<string>();
/** Once per visit: fetches the rest of the game for offline play, and asks whether its version has been withdrawn. */
function lookAfter(t: LocalTable, game: LocalGame) {
  if (looked.has(t.tableId)) return;
  looked.add(t.tableId);
  void keepFiles(game).then(tidy);
  if (navigator.onLine === false) return;
  void api('GET', `/versions/${encodeURIComponent(game.versionId)}`).then((v) => {
    if (typeof v.revoked !== 'string') return;
    return job(t.tableId, async () => {
      const now = await mustRead<LocalTable>('tables', t.tableId);
      if (!now) return;
      await save({ ...now, withdrawn: v.revoked });
      await write('games', game.versionId, { ...((await gameOf(game.versionId)) ?? game), closed: true });
      await tell(t.tableId);
      channel?.postMessage(t.tableId);
    });
  }).catch(() => {});
}

/** Lists again any table whose seat this browser lost, and deletes game versions nothing needs. Leaving a table deletes it
 * with its seat, so one without a seat was never left. */
async function tidy() {
  const inUse = new Set<string>();
  for (const t of await readAll<LocalTable>('tables')) {
    inUse.add(t.rec.version);
    if (savedSeats()[t.tableId]) continue;
    await job(t.tableId, async () => {
      if (!savedSeats()[t.tableId] && (await mustRead('tables', t.tableId))) saveSeat(t.tableId, TOKEN, t.nickname, t.gameName, false);
    });
  }
  await dropOldGames(inUse);
}

export type LocalStart = {
  linkToken: string;
  seats: number;
  /** The seats bots take, by number. All but one: the player has the other. */
  bots?: number[];
  nickname: string;
  botDifficulty?: BotDifficulty;
  /** The options to change. The rest keep the game's defaults. */
  options?: OptionValues;
};

async function create(game: LocalGame, linkToken: string, nickname: string, init: Pick<MatchRecord, 'seats' | 'bots' | 'botDifficulty' | 'options'>): Promise<LocalTable> {
  const seed = [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, '0')).join('');
  const now = Date.now();
  const rec = await startMatch(rulesHost(game), { ...init, version: game.versionId, seed });
  const t: LocalTable = { tableId: newId(), linkToken, gameName: game.name, nickname, rec, created: now, saved: now };
  // The bots' first moves wait for the table's page, which loads after this one has gone.
  if (!(await write('tables', t.tableId, t))) {
    await remove('tables', t.tableId);
    throw new Error('This browser has no room to keep a game.');
  }
  return t;
}

/** Starts a table for one player and bots on this device, and seats them. */
export async function startLocalTable({ linkToken, seats: count, bots: taken, nickname, botDifficulty, options }: LocalStart): Promise<{ tableId: string } | ApiError> {
  const name = nickname.trim().slice(0, 40);
  if (!name) return { error: 'Choose a nickname to join.', status: 400 };
  const game = await gameFor(linkToken);
  if ('error' in game) return game;
  void keepFiles(game); // it carries on while the table opens
  if (!Number.isInteger(count) || count < game.minSeats || count > game.maxSeats)
    return { error: `${game.name} needs ${game.minSeats === game.maxSeats ? game.minSeats : `${game.minSeats} to ${game.maxSeats}`} seats.`, status: 400 };
  const seats = Array.from({ length: count }, (_, i) => `s${i}`);
  const botSeats = seats.filter((_, i) => (taken ? taken.includes(i) : i > 0));
  if (botSeats.length !== count - 1) return { error: 'A table on this device has one player.', status: 400 };
  const declared = game.options ?? [];
  const chosen = resolveOptions(declared, options, count);
  if (!chosen.ok) return { error: chosen.error, status: 400 };
  try {
    const t = await create(game, linkToken, name, { seats, bots: botSeats, ...(game.botDifficulty && botDifficulty ? { botDifficulty } : {}), ...(declared.length ? { options: chosen.values } : {}) });
    saveSeat(t.tableId, TOKEN, name, game.name, false);
    return { tableId: t.tableId };
  } catch (e) {
    return { error: (e as Error).message, status: 422 };
  }
}

export async function deleteLocalTable(tableId: string): Promise<void> {
  await job(tableId, async () => {
    await remove('tables', tableId);
    removeSeat(tableId); // again, in case another tab's tidy listed it while this waited
    await tell(tableId);
  });
  channel?.postMessage(tableId);
}

const pages = new Map<string, string>();
function pageOf(game: LocalGame): string {
  if (!pages.has(game.versionId)) pages.set(game.versionId, gamePage(game));
  return pages.get(game.versionId)!;
}

/** Gives a game's page, which has just loaded, the files it asks for. */
export function serveGame(frame: Window, versionId: string, onError: (e: Error) => void): void {
  serveFiles(frame, gameOf(versionId), onError);
}

function describe(t: LocalTable, game: LocalGame): TableInfo & { seat: string } {
  const { rec, outcome } = t;
  return {
    tableId: t.tableId,
    versionId: rec.version,
    gameName: t.gameName,
    phase: t.ended ? 'ended' : 'live',
    linkToken: t.linkToken,
    frameUrl: '',
    page: pageOf(game),
    turnSeconds: null,
    changedOptions: changedOptions(game.options, rec.options),
    rematchTableId: t.rematchTableId ?? null,
    openTableId: null,
    revoked: t.withdrawn ?? null,
    seat: you(rec),
    seats: rec.seats.map((seat) => ({ seat, bot: rec.bots.includes(seat), nickname: rec.bots.includes(seat) ? null : t.nickname })),
    ended: !!t.ended,
    ...(outcome && t.ended ? { winners: outcome.winners, scores: outcome.scores ?? null, endedAt: t.ended, durationMs: t.ended - t.created } : {}),
    moves: rec.log.length,
  };
}

let lastReplay: { key: string; replay: RoomReplay } | null = null;

/** Answers `path` (`/tables/local-…`) as a host's API would. */
export async function localApi(method: string, path: string): Promise<Response> {
  const url = new URL(path, 'http://x');
  const [, , tableId, ...rest] = url.pathname.split('/');
  const op = [method, ...rest].join(' ');
  const no = (status: number, error: string) => Response.json({ error }, { status });
  try {
    const t = await mustRead<LocalTable>('tables', tableId);
    if (!t) return no(404, GONE);
    const { rec } = t;
    if (op === 'POST leave') {
      await deleteLocalTable(tableId);
      return Response.json({ seq: rec.seq, bots: rec.seats });
    }
    const game = await gameOf(rec.version);
    if (!game) return no(404, 'This game is not on this device any more.');
    if (op === 'GET') return Response.json(describe(t, game));
    // As on a host, a withdrawn version's logs and replays stop being served.
    if (t.withdrawn && /^GET (log|replay)/.test(op)) return no(410, `This game version was withdrawn: ${t.withdrawn}`);
    if (op === 'GET log') {
      const open = (events: GameEvent[]) => events.filter((e) => !e.visibleTo);
      return Response.json({ log: rec.log.map((e) => ({ seq: e.seq, seat: e.seat, events: open(e.events), clientMoveId: e.clientMoveId })) });
    }
    if (op === 'POST rematch') {
      if (!t.ended) return no(409, 'This match has not finished, so a rematch cannot start yet.');
      return await job(tableId, async () => {
        const now = await mustRead<LocalTable>('tables', tableId);
        if (!now) return no(404, GONE);
        if (now.withdrawn) return no(410, `This game version was withdrawn: ${now.withdrawn}`);
        if (now.rematchTableId && (await mustRead('tables', now.rematchTableId))) return Response.json({ tableId: now.rematchTableId });
        const next = await create(game, now.linkToken, now.nickname, now.rec);
        saveSeat(next.tableId, TOKEN, now.nickname, now.gameName, false);
        await save({ ...now, rematchTableId: next.tableId });
        return Response.json({ tableId: next.tableId });
      });
    }
    if (op === 'GET replay' || op === 'GET replay frame') {
      const host = rulesHost(game);
      const status = await host.status(rec.state);
      if (status.publicReplay === false) return no(403, 'This game keeps its raw replay private.');
      if (!status.outcome) return no(409, 'This match is still in play, so its replay is not public yet.');
      if (op === 'GET replay') return Response.json({ version: rec.version, seats: rec.seats, bots: rec.bots, seed: rec.seed, ...(rec.options ? { options: rec.options } : {}), log: rec.log, finalHash: stateHash(rec.state) });
      const seat = url.searchParams.get('seat') || null;
      if (seat && !rec.seats.includes(seat)) return no(400, 'No such seat at this table.');
      if (lastReplay?.key !== tableId) lastReplay = { key: tableId, replay: createRoomReplay(rec, seatNames(t)) };
      return Response.json(await lastReplay.replay.frameAt(host, Number(url.searchParams.get('move')) || 0, seat));
    }
    return no(404, 'A table on this device has no such page.');
  } catch (e) {
    return no(503, (e as Error).message);
  }
}
