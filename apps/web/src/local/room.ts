// A table on this device: one person and bots, with no host. It answers the same API paths and speaks the same socket
// messages as a host's MatchRoom (packages/runtime/src/worker), so the rest of the shell treats both alike.
//
// The player's own browser holds the whole state, other hands included. That is fine for one person playing alone, and it
// is why such a table takes no other player, has no link, and can never move to a host.
import { TUTORIAL_FILE, act, changedOptions, checkTutorial, frameFor, lessonOver, logFor, playInLesson, readOn, replay, resolveOptions, startLesson, startMatch, stateHash, tutorialProblem } from '@boardgamecommons/core';
import type { BotDifficulty, ClientMessage, FigureId, GameEvent, Json, LessonResult, MatchRecord, OptionValues, SeatId, ServerMessage, Status, Tutorial, TutorialStep } from '@boardgamecommons/core';
import { countGame, createRoomReplay, moveFigures, moveSession, passedFrame, playBotsInSteps, rematchSeats, type RoomReplay, type Session } from '@boardgamecommons/core/room';
import { api, markStorageFailed, myFigure, removeSeat, saveSeat, seats as savedSeats, type ApiError } from '../store.ts';
import type { TableInfo } from '../table.tsx';
import { mustRead, putStored, readAll, remove, write } from './db.ts';
import { dropOldGames, gameFile, gameFor, gameOf, replayGame, keepFiles, type LocalGame } from './games.ts';
import { gamePage, serveFiles } from './page.ts';
import { rulesHost } from './rules.ts';

export const LOCAL = 'local-';
export const isLocal = (tableId: string) => tableId.startsWith(LOCAL);
const LESSON = `${LOCAL}learn-`;
/** A table where a player learns a game. There is one for each game, so opening it again goes on where they left off. */
export const isLesson = (tableId: string) => tableId.startsWith(LESSON);
/** Stands where a seat token would. It opens nothing: a table here is reachable only from this browser. */
export const TOKEN = 'local';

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
  /** On a rematch: the score its seats began with. */
  session?: Session;
  /** On a rematch: the figures its seats kept from the last table. */
  figures?: Record<SeatId, FigureId>;
  /** Why the version was withdrawn, once the host has said so. */
  withdrawn?: string;
  /** On a lesson's table: what is being taught, and how far it has got. Other tables have none. */
  lesson?: { tutorial: Tutorial; step: number; kind?: 'turn' | 'studio' };
  /** The starting position of a what-if game. Its own log and random stream start here. */
  initialState?: Json;
  practiceOf?: { tableId: string; started: number };
};

const GONE = 'This table is not on this device.';
/** As on a host: a game whose bots never yield stops there. */
const MAX_BOT_MOVES = 5000;

/** The part of a table's id that people see. */
export const shortId = (tableId: string) => (isLocal(tableId) ? tableId.slice(LOCAL.length) : tableId).slice(0, 6);

function localHost(game: LocalGame, table: Pick<LocalTable, 'initialState'>) {
  const host = rulesHost(game);
  const initial = table.initialState;
  if (initial !== undefined) host.setup = async () => initial;
  return host;
}

const you = (rec: MatchRecord) => rec.seats.find((s) => !rec.bots.includes(s))!;
const newId = () => LOCAL + [...crypto.getRandomValues(new Uint8Array(12))].map((b) => b.toString(16).padStart(2, '0')).join('');
/** False when the table only lives until this page closes. */
async function save(t: LocalTable): Promise<boolean> {
  const safe = await write('tables', t.tableId, { ...t, saved: Date.now() });
  if (!safe) markStorageFailed();
  return safe;
}
/** As a host's: the games finished up to and with this table, and who has won them. */
const scoreAt = (t: LocalTable) => (t.ended && t.outcome ? countGame(t.session, t.outcome.winners) : t.session ?? null);
const seatNames = (t: LocalTable) => ({ [you(t.rec)]: t.nickname });
/** The player's figure is this browser's own choice, so a table here only looks it up. */
const figures = (t: LocalTable) => {
  const mine = myFigure();
  return mine ? { ...t.figures, [you(t.rec)]: mine } : t.figures;
};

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
  const frame = await frameFor(rulesHost(game), t.rec, you(t.rec), { seatNames: seatNames(t), figures: figures(t) });
  if (t.lesson) frame.canUndo = false; // the script only goes forwards
  return { messages: [{ t: 'frame', frame }, ...(t.rematchTableId ? [{ t: 'rematch', tableId: t.rematchTableId, initiatedBy: t.nickname } as const] : [])] };
}

/** Tells this tab's sockets how the table stands. */
async function tell(tableId: string) {
  await tellTable(tableId);
  for (const heard of lessonWatchers.get(tableId) ?? []) heard();
}

async function tellTable(tableId: string) {
  const open = sockets.get(tableId);
  if (!open?.size) return;
  const { messages, close } = await news(tableId);
  for (const s of [...open]) {
    for (const m of messages) s.hear(m);
    if (close) s.shut(4410);
  }
}

/** Tells this tab's sockets of the moves since `from`, a step at a time, so the page can show each in turn. A step whose view
 * fails is left out: the page sees that the next does not follow on, and syncs. */
async function tellMoves(game: LocalGame, t: LocalTable, from: number, steps: MatchRecord[], ended = true) {
  for (const rec of steps) {
    const open = sockets.get(t.tableId);
    if (!open?.size) return;
    try {
      const made = await frameFor(rulesHost(game), rec, you(rec), { seatNames: seatNames(t), figures: figures(t), logAfterSeq: from });
      if (made.outcome && !ended) return; // told once the table says it is over, or the page would read it as still in play
      const more = rec !== steps.at(-1) || (!ended && (made.asking || made.activeSeats.some((s) => rec.bots.includes(s))));
      const frame = more ? passedFrame(made) : made;
      for (const s of [...open]) s.hear({ t: 'frame', frame, logFromSeq: from });
    } catch (e) {
      if (rec === steps.at(-1)) throw e;
    }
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
  if (msg?.t === 'sync' || msg?.t === 'figure') {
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
    if (t.lesson) {
      if (msg.t === 'undo') return { t: 'error', error: 'A lesson only goes forwards.' };
      const host = rulesHost(game);
      const move = msg.move as Json;
      const answer = await teach(t, playInLesson(host, { ...t.lesson, rec: t.rec }, move, clientMoveId), clientMoveId);
      if (answer && t.lesson.tutorial.steps[t.lesson.step].moves) {
        const tried = await act(host, t.rec, you(t.rec), { kind: 'move', move });
        for (const heard of lessonWatchers.get(tableId) ?? []) heard(tried.ok ? () => practise(t, tried.rec) : undefined);
      }
      return answer;
    }
    const res = await act(localHost(game, t), t.rec, you(t.rec), msg.t === 'undo' ? { kind: 'undo' } : { kind: 'move', move: msg.move as Json, clientMoveId });
    if (!res.ok) return { t: 'error', error: res.error, clientMoveId };
    if (!res.duplicate) {
      const next = { ...t, rec: res.rec };
      await save(next); // the move is safe before the bots think about it
      if (msg.t === 'move') await tellMoves(game, t, t.rec.seq, [res.rec], false).catch(() => {}); // the bots still move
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

/** Keeps what a lesson came to. A move that doesn't count leaves the table as it was. */
async function teach(t: LocalTable, played: Promise<LessonResult>, clientMoveId?: string): Promise<ServerMessage | null> {
  const res = await played;
  if (!res.ok) return { t: 'error', error: res.error, clientMoveId };
  const { rec, step } = res.lesson;
  await save({ ...t, rec, lesson: { ...t.lesson!, step } });
  channel?.postMessage(t.tableId);
  await tell(t.tableId);
  return null;
}

type Heard = (practice?: () => Promise<string>) => void;
const lessonWatchers = new Map<string, Set<Heard>>();

/** Calls `heard` whenever a lesson's table may have changed. Returns the way to stop. */
export function watchLesson(tableId: string, heard: Heard): () => void {
  const set = lessonWatchers.get(tableId) ?? new Set();
  lessonWatchers.set(tableId, set.add(heard));
  return () => void set.delete(heard);
}

/** `started` tells one go at the lesson from the next. */
export type LessonNow = { step: TutorialStep; index: number; steps: number; over: boolean; started: number; kind?: 'turn' | 'studio' };

/** The step a lesson is on, or null when it is not on this device. */
export async function lessonNow(tableId: string): Promise<LessonNow | null> {
  const t = await mustRead<LocalTable>('tables', tableId);
  if (!t?.lesson) return null;
  const { tutorial, step } = t.lesson;
  return { step: tutorial.steps[step], index: step, steps: tutorial.steps.length, over: lessonOver(t.lesson), started: t.created, kind: t.lesson.kind };
}

/** Goes on from a step that is only read. False when the lesson stays where it was. */
export async function lessonNext(tableId: string): Promise<boolean> {
  return job(tableId, async () => {
    const t = await mustRead<LocalTable>('tables', tableId);
    const game = t && (await gameOf(t.rec.version));
    if (!t?.lesson || !game || t.withdrawn) return false;
    return (await teach(t, readOn(rulesHost(game), { ...t.lesson, rec: t.rec }))) === null;
  });
}

/** The parts of a WebSocket the shell uses. */
export type TableSocket = {
  readonly readyState: number;
  onopen: (() => void) | null;
  onmessage: ((e: { data: string }) => void) | null;
  onclose: ((e: { code: number; reason?: string }) => void) | null;
  send(data: string): void;
  close(): void;
};

/** Stands in for the WebSocket to a room. */
export class LocalSocket implements TableSocket {
  readyState: number = WebSocket.CONNECTING;
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onclose: ((e: { code: number; reason?: string }) => void) | null = null;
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
        if (t && game && !t.ended && !t.withdrawn && !t.lesson) await bots(game, t);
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
    if (!t.lesson || !lessonOver(t.lesson)) inUse.add(t.rec.version);
    if (t.lesson) continue; // a lesson is opened from its game, and is not listed with the player's tables
    if (savedSeats()[t.tableId]) continue;
    await job(t.tableId, async () => {
      if (!savedSeats()[t.tableId] && (await mustRead('tables', t.tableId))) saveSeat(t.tableId, TOKEN, t.nickname, t.gameName, { remember: false });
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

const newSeed = () => [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, '0')).join('');

async function create(game: LocalGame, linkToken: string, nickname: string, { session, figures, initialState, ...init }: Pick<MatchRecord, 'seats' | 'bots' | 'botDifficulty' | 'options'> & Pick<LocalTable, 'session' | 'figures' | 'initialState'>): Promise<LocalTable> {
  const seed = newSeed();
  const now = Date.now();
  const rec = await startMatch(localHost(game, { initialState }), { ...init, version: game.versionId, seed });
  const t: LocalTable = { tableId: newId(), linkToken, gameName: game.name, nickname, rec, initialState, created: now, saved: now, ...(session ? { session } : {}), ...(figures ? { figures } : {}) };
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
    saveSeat(t.tableId, TOKEN, name, game.name, { remember: false });
    return { tableId: t.tableId };
  } catch (e) {
    return { error: (e as Error).message, status: 422 };
  }
}

/** Whether the version a link opens now can be learned by playing it. */
export async function hasLesson(linkToken: string): Promise<boolean> {
  const game = await gameFor(linkToken);
  return !('error' in game) && game.files.includes(TUTORIAL_FILE);
}

/** Opens a game's lesson: the one this device is part way through, or a new one. `again` starts it over. */
export async function openLesson({ linkToken, nickname, again = false }: { linkToken: string; nickname?: string; again?: boolean }): Promise<{ tableId: string } | ApiError> {
  const going = (await readAll<LocalTable>('tables')).find((t) => t.lesson && !t.lesson.kind && t.linkToken === linkToken && !t.withdrawn && !lessonOver(t.lesson));
  if (going && !again && (await gameOf(going.rec.version))) return { tableId: going.tableId };
  const game = await gameFor(linkToken);
  if ('error' in game) return game;
  if (!game.files.includes(TUTORIAL_FILE)) return { error: `${game.name} has no lesson yet.`, status: 404 };
  const tableId = LESSON + game.gameId;
  try {
    const tutorial = JSON.parse(String(await gameFile(game, TUTORIAL_FILE))) as Tutorial;
    const problem = tutorialProblem(tutorial);
    if (problem) throw new Error(problem);
    await installLesson(game, linkToken, tableId, tutorial, nickname);
  } catch (e) {
    console.error(`the lesson could not start: ${(e as Error).message}`);
    return { error: 'Could not open this lesson. Check your connection and try again.', status: 0 };
  }
  void keepFiles(game);
  return { tableId };
}

async function installLesson(game: LocalGame, linkToken: string, tableId: string, tutorial: Tutorial, nickname?: string, kind?: 'turn' | 'studio') {
  const host = rulesHost(game);
  if (kind === 'turn') {
    const first = tutorial.steps.findIndex(s => s.moves);
    if (first < 0) throw new Error('This lesson has no playable turn.');
    tutorial = { ...tutorial, steps: [...tutorial.steps.slice(0, first + 1), { text: 'You’ve played your first turn.' }] };
  }
  let lesson = await startLesson(host, tutorial, game.versionId);
  if (kind === 'turn') {
    while (!lessonOver(lesson) && !tutorial.steps[lesson.step].moves) {
      const next = await readOn(host, lesson);
      if (!next.ok) throw new Error(next.error);
      lesson = next.lesson;
    }
  }
  const { rec, step } = lesson;
  await job(tableId, async () => {
    const now = Date.now();
    const table = { tableId, linkToken, gameName: game.name, nickname: nickname?.trim().slice(0, 40) || 'Guest', rec, created: now, saved: now, lesson: { tutorial, step, kind } };
    if (!kind) await save(table);
    else if (!(await putStored('tables', tableId, table))) throw new Error('This browser has no room to save the exercise.');
    await tell(tableId);
  });
  channel?.postMessage(tableId);
  return tableId;
}

async function sourceTable(tableId: string) {
  if (!isLocal(tableId)) throw new Error(GONE);
  const t = await mustRead<LocalTable>('tables', tableId);
  const game = t && await gameOf(t.rec.version);
  if (!t || !game) throw new Error(GONE);
  if (t.withdrawn || game.closed) throw new Error('This game version was withdrawn.');
  return { t, game };
}

async function practise(from: LocalTable, rec: MatchRecord) {
  return job(from.tableId, async () => {
    const { t } = await sourceTable(from.tableId);
    if (!t.lesson || t.created !== from.created || t.lesson.step !== from.lesson?.step || t.rec.seq !== from.rec.seq)
      throw new Error('The lesson has moved on. Choose a move again.');
    const tableId = newId();
    const now = Date.now();
    const { linkToken, nickname, gameName } = t;
    const practiceOf = { tableId: t.tableId, started: t.created };
    if (!(await putStored('tables', tableId, { tableId, linkToken, gameName, nickname, rec, created: now, saved: now, practiceOf }))) {
      throw new Error('This browser has no room to keep a practice game.');
    }
    saveSeat(tableId, TOKEN, nickname, gameName, { remember: false });
    return tableId;
  });
}

export async function tryLesson(tableId: string, shown: LessonNow) {
  const { t, game } = await sourceTable(tableId);
  if (!t.lesson || t.created !== shown.started || t.lesson.step !== shown.index || !shown.step.moves)
    throw new Error('The lesson has moved on. Choose a move again.');
  const status = await rulesHost(game).status(t.rec.state);
  if (status.publicReplay === false) throw new Error('This game keeps its replay private.');
  return practise(t, t.rec);
}

export async function practiceOrigin(tableId: string) {
  const source = (await mustRead<LocalTable>('tables', tableId))?.practiceOf;
  if (!source) return null;
  const t = await mustRead<LocalTable>('tables', source.tableId);
  return t?.lesson && !t.withdrawn && t.created === source.started ? t.tableId : null;
}

export async function tryReplay(info: TableInfo, position: number, nickname: string, preferred: SeatId | null) {
  // Ask the same permission gate as the scrubber again, including for a cached frame.
  const raw = await api('GET', `/tables/${info.tableId}/replay`);
  if (raw.error) throw new Error(raw.error);
  const source: Pick<MatchRecord, 'version' | 'seats' | 'bots' | 'seed' | 'options' | 'log'> & { initialState?: Json } = raw;
  if (source.version !== info.versionId || !Number.isInteger(position) || position < 0 || position >= source.log.length)
    throw new Error('Choose a position before the end of the game.');
  const { version, seats, options } = source;
  const linkToken = info.linkToken ?? '';
  const game = await replayGame(version, linkToken, seats.length);
  const host = localHost(game, isLocal(info.tableId) ? source : {});
  const { state } = await replay(host, source, source.log.slice(0, position), { mode: 'fast' });
  const status = await host.status(state);
  const seat = preferred && status.activeSeats.includes(preferred) ? preferred : status.activeSeats[0];
  if (status.outcome || !seat || !seats.includes(seat)) throw new Error('Choose a position with a move to play.');
  const bots = seats.filter(s => s !== seat);
  const name = nickname.trim().slice(0, 40) || 'Guest';
  const { tableId } = await create(game, linkToken, name, { seats, bots, options, initialState: state });
  saveSeat(tableId, TOKEN, name, game.name, { remember: false });
  return tableId;
}

export async function replayLesson(tableId: string, position: number) {
  const { t, game } = await sourceTable(tableId);
  if (t.lesson || !t.ended) throw new Error('Choose a completed practice game.');
  const { recordLesson } = await import('./record-lesson.ts');
  const tutorial = await recordLesson(rulesHost(game), t.rec, position);
  return { tutorial, linkToken: t.linkToken, version: game.versionId };
}

export async function tryTurn(linkToken: string) {
  const game = await gameFor(linkToken);
  if ('error' in game) throw new Error(game.error);
  if (!game.files.includes(TUTORIAL_FILE)) throw new Error('This game has no lesson yet.');
  const tutorial = JSON.parse(String(await gameFile(game, TUTORIAL_FILE))) as Tutorial;
  const problem = tutorialProblem(tutorial);
  if (problem) throw new Error(problem);
  void keepFiles(game);
  return installLesson(game, linkToken, LESSON + 'turn:' + game.gameId, tutorial, undefined, 'turn');
}

export async function previewLesson(linkToken: string, raw: unknown, version?: string) {
  const game = await gameFor(linkToken);
  if ('error' in game) throw new Error(game.error);
  if (version && version !== game.versionId) throw new Error('This exercise needs a different game version.');
  const problem = tutorialProblem(raw);
  if (problem) throw new Error(problem);
  const tutorial = raw as Tutorial;
  if (tutorial.seats < game.minSeats || tutorial.seats > game.maxSeats) throw new Error('Check the player count for this game.');
  if (!tutorial.steps.some(s => s.moves)) throw new Error('Choose a lesson with a playable move.');
  const result = await checkTutorial(rulesHost(game), tutorial);
  if (!result.ok) throw new Error(result.problems[0]);
  void keepFiles(game);
  return installLesson(game, linkToken, LESSON + 'studio:' + game.gameId, tutorial, undefined, 'studio');
}

export async function replayExercise(tableId: string) {
  const { t, game } = await sourceTable(tableId);
  if (!t.lesson?.kind) throw new Error('This exercise is unavailable.');
  return installLesson(game, t.linkToken, tableId, t.lesson.tutorial, t.nickname, t.lesson.kind);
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
export function serveGame(frame: Window, versionId: string, onError: (e: Error) => void, onFocus?: () => void): void {
  serveFiles(frame, gameOf(versionId), onError, onFocus);
}

function describe(t: LocalTable, game: LocalGame): TableInfo & { seat: string; whatIf: boolean } {
  const { rec, outcome } = t;
  return {
    tableId: t.tableId,
    versionId: rec.version,
    gameName: t.gameName,
    whatIf: t.initialState !== undefined,
    phase: t.ended ? 'ended' : 'live',
    linkToken: t.linkToken,
    frameUrl: '',
    page: pageOf(game),
    turnSeconds: null,
    changedOptions: changedOptions(game.options, rec.options),
    rematchTableId: t.rematchTableId ?? null,
    session: scoreAt(t),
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
export async function localApi(method: string, path: string, body?: string): Promise<Response> {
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
      return Response.json({ log: logFor(rec.log, null).map((e, i) => ({ ...e, clientMoveId: rec.log[i].clientMoveId })) });
    }
    if (op === 'POST rematch') {
      if (!t.ended) return no(409, 'This match has not finished, so a rematch cannot start yet.');
      return await job(tableId, async () => {
        const now = await mustRead<LocalTable>('tables', tableId);
        if (!now) return no(404, GONE);
        if (now.withdrawn) return no(410, `This game version was withdrawn: ${now.withdrawn}`);
        if (now.rematchTableId && (await mustRead('tables', now.rematchTableId))) return Response.json({ tableId: now.rematchTableId });
        const { seats, bots, botDifficulty, options } = now.rec;
        const from = rematchSeats(seats, !!body && JSON.parse(body).swap === true);
        const next = await create(game, now.linkToken, now.nickname, {
          seats, bots: seats.filter((seat) => bots.includes(from[seat])), botDifficulty, options, session: moveSession(scoreAt(now)!, from), figures: moveFigures(figures(now), from),
        });
        saveSeat(next.tableId, TOKEN, now.nickname, now.gameName, { remember: false });
        await save({ ...now, rematchTableId: next.tableId });
        return Response.json({ tableId: next.tableId });
      });
    }
    if (op === 'GET replay' || op === 'GET replay frame') {
      const host = localHost(game, t);
      const status = await host.status(rec.state);
      if (status.publicReplay === false) return no(403, 'This game keeps its raw replay private.');
      if (!status.outcome) return no(409, 'This match is still in play, so its replay is not public yet.');
      if (op === 'GET replay') return Response.json({ initialState: t.initialState, version: rec.version, seats: rec.seats, bots: rec.bots, seed: rec.seed, ...(rec.options ? { options: rec.options } : {}), log: rec.log, finalHash: stateHash(rec.state) });
      const seat = url.searchParams.get('seat') || null;
      if (seat && !rec.seats.includes(seat)) return no(400, 'No such seat at this table.');
      if (lastReplay?.key !== tableId) lastReplay = { key: tableId, replay: createRoomReplay(rec, seatNames(t), { figures: figures(t) }) };
      return Response.json(await lastReplay.replay.frameAt(host, Number(url.searchParams.get('move')) || 0, seat));
    }
    return no(404, 'A table on this device has no such page.');
  } catch (e) {
    return no(503, (e as Error).message);
  }
}
