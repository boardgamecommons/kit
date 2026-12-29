/// <reference path="./workerd.d.ts" />
// Runs inside workerd. One MatchRoom Durable Object per table: it owns the MatchRecord, persists it to its
// own SQLite storage after every accepted action, talks to seats over hibernatable WebSockets, and runs the
// rules through env.SANDBOX (a Node function in the control plane). No timers: the turn clock is an alarm. The one wait is inside a job (RETRY_MS).
import { DurableObject } from 'cloudflare:workers';
import { CHAT_HISTORY_LIMIT, CHAT_MAX_LENGTH, RAISE_MS, REACTION_IDS, act, botMove, frameFor, frameFromView, hasMove, isFigureId, logFor, playersDue, startMatch, stateHash, teamTalk } from '@boardgamecommons/core';
import type { Absence, Action, BotDifficulty, ChatMessage, ChatSettings, ChatVoice, ClientMessage, FigureId, Frame, GameEvent, GameHost, HandMoment, HandShown, Json, LobbyState, MatchRecord, OptionValues, ReactionId, SeatId, ServerMessage, Status } from '@boardgamecommons/core';
import { createRoomReplay, NUDGE_AFTER_MS, SHAKE_REST_MS, TABLE_REST_MS, isHand, passedFrame, playBotsInSteps, readHand, type RoomReplay } from '@boardgamecommons/core/room';
import { seatLabel } from '../catalog.ts';
import { ChatCheckError, chatCheckerFrom, type ChatCheckEnv } from '../chat-check.ts';
import { isRefused } from '../filter.ts';
import { HEALTH, HEALTH_VALUE } from '../health.ts';
import { REQUEST_HEADER, fault, log, setLogLevel, type Counter, type Counts, type LogEvent, type LogFields, type LogLevel } from '../log.ts';
import type { QuickMatch, ReleasedSeat } from '../quick-match.ts';
import { MOST_KEPT, OVER_SHARE, SAFE_MS, VoiceError, judge, transcriberFrom, type NoteSent, type VoiceEnv } from '../voice.ts';
import { PRE_TIMEOUT_MIN_SECONDS, computeAlarmSchedule, type RoomAlertKind } from '../push.ts';

interface Env extends ChatCheckEnv, VoiceEnv {
  ROOMS: any;
  SANDBOX: { fetch(url: string, init: object): Promise<Response> };
  TELEMETRY: { fetch(url: string, init: object): Promise<Response> };
  INTERNAL_KEY: string;
  PUSH_WARNING_MIN_SECONDS?: string;
  LOG_LEVEL?: LogLevel;
}
type Meta = {
  tableId?: string;
  turnSeconds?: number;
  turnDeadlineMs?: number;
  alarmStage?: 'warning' | 'timeout';
  warningSentDeadlineMs?: number;
  timerPhase?: string;
  timerSeconds?: number | null;
  revoked?: string;
  timeouts?: Record<SeatId, number>;
  rematchTableId?: string;
  rematchInitiatedBy?: string;
  rematchSwapped?: boolean;
  /** The rematch is not for spectators: anyone could be watching a table that was public. */
  rematchPlayersOnly?: boolean;
  seatNames?: Record<SeatId, string>;
  /** The figures players chose, until their seat is somebody else's. */
  figures?: Record<SeatId, FigureId>;
  /** At a rematch: the figures its players showed at the last table, for each to have again if they come back without choosing one. */
  lastFigures?: Record<SeatId, FigureId>;
  /** What the host set for chat. Absent on a table made before there was a choice, which keeps the filter on for good. */
  chat?: RoomChat;
  /** The game ended long ago and its chat was deleted (retention.ts), so nobody can start it again. */
  chatClosed?: boolean;
  /** Since when each seat has been due to move, for `stalled` and for nudges. */
  dueSince?: Record<SeatId, number>;
  /** A question is open whose answerers are a secret (Game.asking). */
  asking?: true;
  /** The seats that have had a page on show since it opened. */
  visited?: SeatId[];
  /** Somebody gave up a seat during it, so it stays open until this time, whether or not that seat had a choice. `then` is when the room's clock
   * was to ring. */
  hold?: { until: number; then: number | null };
  /** The turns somebody has been nudged on, by when they began. Saved, like the last shakes, so that a room that sleeps doesn't forget and
   * let a player be pestered. Only times are kept, never who did it to whom. */
  nudged?: Record<SeatId, number>;
  shaken?: { at: number; by: Record<SeatId, number> };
  /** The last chat row from before the host passed a seat on. Whoever has the seat now can't take that chat back. */
  passedOn?: Record<SeatId, number>;
  /** Seats the host has made a link for that nobody has opened yet. */
  linkOut?: SeatId[];
  /** The last chat row from before the filter was last turned on. The chat checker is never sent what was said before it. */
  unfilteredTo?: number;
  /** Log positions an undo has replaced: a reader who stopped between `from` and `to` may hold entries that are gone. */
  rewritten?: { from: number; to: number };
  /** A commit report the catalogue has not accepted yet. */
  unreported?: string;
  /** Seats given up before the match, until a report that names them is accepted. */
  released?: ReleasedSeat[];
  /** While the table waits: when each player took their seat, as the catalogue has it, when their page was last known to be open, and the
   * most players an alert has told them of since. */
  came?: Record<SeatId, { joined: number; seen: number; told?: number }>;
  /** At a public table, once the match has started: whose first move is still to come. */
  firstMoves?: { seconds: number; seats: SeatId[]; /** The clock now running is the short one. */ running?: boolean };
};
type TeamTalk = NonNullable<ReturnType<typeof teamTalk>>;
type RoomChat = { strangers: boolean; filter: boolean; reactionsOnly: boolean };
/** A table still waiting for players: what its match will start from. */
type PendingLobby = { version: string; seats: SeatId[]; bots: SeatId[]; botDifficulty?: BotDifficulty; options?: OptionValues; seed: string; turnSeconds?: number; quick?: QuickMatch };

const DEFAULT_CHAT: RoomChat = { strangers: true, filter: true, reactionsOnly: false };
const NAME_REFUSED = { error: 'That name has a word this table doesn’t allow. Choose another.', code: 'NAME_REFUSED' };
/** Chat its writer took back is kept for reports (retention.ts), at most this much of it. */
const HIDDEN_LIMIT = 1000;
/** A reported message comes with this many before it. */
const REPORT_CONTEXT = 10;
const BOT_CPU_MS = 1000;
/** A move that took this long, with its wait for the moves before it and the bots' answers, is a slow one. */
const SLOW_MOVE_MS = 2000;
/** Counts go to the catalogue together, at most this often. */
const COUNTS_EVERY_MS = 10_000;
/** Due this long with no move on a turn with no clock, a seat may be handed to a bot (ADR 0009). A clock says for itself when a turn is over. */
const STALLED_MS = 7 * 86_400_000;
/** How long a question stays open once somebody has given up a seat in it. */
const HOLD_MS = 8_000;
const BOT_HOLDS_SEAT = 'The match started without you, and a bot has that seat.';
// One room action may chain this many bot moves; a game whose bots never yield stalls instead of hogging the room.
const MAX_BOT_MOVES = 5000;
/** The wait before the bots' second try, when the host failed and not the rules. */
const RETRY_MS = 250;
// Incoming WebSocket guardrails: cap frame size before decoding/parsing, bound queued room work, and rate-limit per seat/spectator socket.
const MAX_WS_FRAME_BYTES = 16 * 1024;
const MAX_PENDING_JOBS = 32;
const MAX_SPECTATOR_PENDING_JOBS = 4;
const MAX_SPECTATORS = 32;
const WS_RATE_WINDOW_MS = 10_000;
const WS_RATE_MAX_MESSAGES = 250;
const SPECTATOR_WS_RATE_MAX_MESSAGES = 10;

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function frameByteLength(data: string | ArrayBuffer): number {
  if (typeof data !== 'string') return data.byteLength;
  // Every UTF-16 code unit encodes to at least 1 UTF-8 byte, so skip encoding strings already past the limit.
  if (data.length > MAX_WS_FRAME_BYTES) return data.length;
  return textEncoder.encode(data).byteLength;
}
const CHAT_RATE_LIMIT = 5;
const CHAT_RATE_WINDOW_MS = 10_000;
/** Rows of `chat` that the player at a seat was sent: bind the seat, then `heardFrom` it. */
const HEARD = '(heard IS NULL OR (EXISTS (SELECT 1 FROM json_each(heard) WHERE value = ?) AND n > ?))';
const chatMessage = (r: any): ChatMessage => ({ id: String(r.id), seat: String(r.seat), text: String(r.text), ts: Number(r.ts), ...(r.team === null ? {} : { team: String(r.team) }), ...(r.voice ? { voice: JSON.parse(r.voice) as ChatVoice } : {}) });
/** The columns `chatMessage` reads. */
const MESSAGE = 'id, seat, text, ts, team, voice';
const NO_TEAM_CHAT = 'You can’t write to your team alone just now.';
const CHAT_TOO_FAST = 'You are sending chat messages too quickly. Wait a few seconds and try again.';
/** Notes from one seat being written out at once. */
const NOTES_IN_HAND = 2;
/** Recordings from one seat that may be written out in a minute, refused ones too: each is paid for, and each is another go at having a
 * refused word misheard. One note with refused words takes up to five. */
const WRITE_OUTS_A_MINUTE = 15;
/** Refused recordings remembered for each seat. */
const REFUSED_LIMIT = 50;
/** How many messages before the new one the chat checker reads. */
const CHAT_CHECK_BEFORE = 4;
const REACTION_RATE_WINDOW_MS = 2_000;
const REACTION_SET = new Set<string>(REACTION_IDS);
// Hands are counted here and never by the catalogue: a call for each would hold up the table. A page sends a moving finger about
// seven times a second, so only a flood goes past these, and it is dropped without a word. Sending is what costs: one process passes on
// a few thousand hands a second before moves wait.
const MAX_HAND_BYTES = 256;
const TOUCH_LIMIT = { count: 20, ms: 2_000 };
/** Everything a hand does but touch, together. */
const CALL_LIMIT = { count: 5, ms: 4_000 };
const RAISE_LIMIT = { count: 2, ms: 10_000 };
const FIGURE_LIMIT = { count: 5, ms: 10_000 };
/** How often one seat's coming and going is told. Past this, the table hears how it stands with the first message from anyone once there is
 * room again: a page says its own no more than every two seconds, so only a flood waits. */
const PRESENCE_LIMIT = { count: 6, ms: 5_000 };
const BAD_HAND = 'That touch was not one a table can show.';
/** What a socket carries through the room's sleep. `device` is the browser of a player with an account, so that one can be ended alone. */
type Attachment = { seat: SeatId | null; device?: string; visitor?: string; request?: string; away?: true; letGo?: true };

/** What the API passes on of a voice note once it has checked who sent it and what kind of file it is. `talker` is from `voicestart`. */
type SentNote = { seat: SeatId; talker: string; note: NoteSent; type: string; base64: string };
/** Plain, because two requests may wait for the same one. */
type NoteAnswer = { status: number; body: { error?: string; cut?: [number, number][] } };
const SENT: NoteAnswer = { status: 200, body: {} };
const NOTE_REFUSED = 'Not sent: this table doesn’t allow messages like that.';
/** The page offers to send it again after a 429 or a 5xx, and after no other. */
const noteRefused = (error: string, status = 400): NoteAnswer => ({ status, body: { error } });

/** A rules call that gave no answer: 422 if the rules are at fault, 503 if the host is. */
class RulesError extends Error {
  status: number;
  constructor(status: number, detail?: string, code?: string) {
    // Sandbox limits are fixed categories. Never interpolate the game's error text.
    const message = status === 503 && code === 'host' ? 'The host could not load this game. Try again.'
      : status === 503 ? 'The host could not run this game’s rules. Try again.'
      : code === 'cpu' ? 'The game’s rules exceeded the time limit.'
      : code === 'memory' ? 'The game’s rules exceeded the memory limit.'
      : code === 'stack' ? 'The game’s rules exceeded the stack limit.'
      : 'The game’s rules failed. Try again.';
    super(message, { cause: detail });
    this.name = 'RulesError';
    this.status = status;
  }
}
/** The refusal for an action whose rules call failed. */
const refused = (e: unknown) => Response.json({ error: (e as Error).message }, { status: e instanceof RulesError && e.status === 503 ? 503 : 422 });

export class MatchRoom extends DurableObject<Env> {
  rec: MatchRecord | null | undefined;
  private lobby: PendingLobby | null | undefined;
  meta: Meta | undefined;
  chain: Promise<unknown> = Promise.resolve();
  pendingJobs = 0;
  seatMessageTimes = new Map<SeatId | null, number[]>();
  reactionTimes = new Map<SeatId, number>();
  private recentTimes = new Map<string, number[]>();
  private handsUp = new Set<SeatId>();
  /** Until when each hand is up for a high five, and whose hands that player doesn't want to meet. */
  private raised = new Map<SeatId, { until: number; hides: SeatId[] }>();
  /** The seat whose last change the table has not been told. */
  private presenceOwed: SeatId | null = null;
  private checker = chatCheckerFrom(this.env as Env);
  private transcriber = transcriberFrom(this.env as Env);
  /** When each seat's last recordings were written out. */
  private writeOuts = new Map<SeatId, number[]>();
  /** Tells this room from the one that stood here before it was put away and woken, which counted `chatOwner` from nothing. */
  private readonly woken = crypto.randomUUID();
  /** Voice notes being written out, by id. */
  private notes = new Map<string, { seat: SeatId; answer: Promise<NoteAnswer> }>();
  private checkTimes = new Map<SeatId, number[]>();
  /** Messages not sent out yet: one is being checked, or an earlier one is. */
  private waiting = new Set<string>();
  /** The last of them, so they go out in the order they came. */
  private checking: Promise<unknown> = Promise.resolve();
  /** Goes up when a seat changes hands or its chat is taken back. A message still being checked then belongs to nobody here. */
  private chatOwner = new Map<SeatId, number>();
  private spectatorMessageTimes = new WeakMap<WebSocket, number[]>();
  private publicFrameCache: { seq: number; frame: Frame } | null = null;
  private pendingPublicFrame: Promise<{ rec: MatchRecord | null; revoked: boolean; frame: Frame | null }> | null = null;
  private erased = false;
  /** The request whose job is running, for the log. Jobs run one at a time. */
  private request: string | undefined;
  private counts: Counts = {};
  private countsSent = 0;
  /** The seats last sent an alert that it is their turn. */
  private called: SeatId[] = [];
  private replayCache: { version: string; seq: number; engine: RoomReplay } | null = null;

  constructor(ctx: any, env: Env) {
    super(ctx, env);
    if (env.LOG_LEVEL) setLogLevel(env.LOG_LEVEL);
    this.createTables();
  }

  private log(event: LogEvent, fields: LogFields = {}) {
    log(event, { request: this.request, table: this.meta?.tableId, ...fields });
  }

  /** Adds to the host's counts. A few can be lost when the room sleeps between two sends; the log has every one. */
  private count(name: Counter) {
    this.counts[name] = (this.counts[name] ?? 0) + 1;
    if (Date.now() - this.countsSent >= COUNTS_EVERY_MS) this.sendCounts();
  }

  private sendCounts() {
    if (!Object.keys(this.counts).length) return;
    const { request } = this;
    const body = JSON.stringify(this.counts);
    this.counts = {};
    this.countsSent = Date.now();
    this.ctx.waitUntil(this.env.TELEMETRY.fetch('http://telemetry/counts', { method: 'POST', body })
      .then((res) => {
        if (!res.ok) this.log('report-failed', { request, op: 'counts', status: res.status });
      })
      .catch((e) => this.log('report-failed', { request, op: 'counts', ...fault(e) })));
  }

  private createTables() {
    this.ctx.storage.sql.exec(`CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS actions (n INTEGER PRIMARY KEY AUTOINCREMENT, seq INTEGER NOT NULL, kind TEXT NOT NULL, body TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS chat (n INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, seat TEXT NOT NULL, text TEXT NOT NULL, ts INTEGER NOT NULL, hidden INTEGER, team TEXT, heard TEXT, voice TEXT, said TEXT);
      CREATE TABLE IF NOT EXISTS recordings (id TEXT PRIMARY KEY, ts INTEGER NOT NULL, type TEXT NOT NULL, base64 TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS refused (hash TEXT NOT NULL, id TEXT NOT NULL, seat TEXT NOT NULL, ts INTEGER NOT NULL, answer TEXT NOT NULL, PRIMARY KEY (hash, id));`);
    // Tables made by an older Kit. `team` and `heard`, the seats it was sent to as JSON, are null on a message for everyone.
    const has = new Set(this.ctx.storage.sql.exec('PRAGMA table_info(chat)').toArray().map((c) => c.name));
    for (const [name, type] of [['hidden', 'INTEGER'], ['team', 'TEXT'], ['heard', 'TEXT'], ['voice', 'TEXT'], ['said', 'TEXT']]) if (!has.has(name)) this.ctx.storage.sql.exec(`ALTER TABLE chat ADD COLUMN ${name} ${type}`);
  }

  /** Room work runs one job at a time: sandbox calls are awaits, and two moves must not interleave. */
  run<T>(job: () => Promise<T>, request?: string): Promise<T> {
    this.pendingJobs++;
    const p = this.chain.then(async () => {
      this.request = request;
      try {
        await this.reportAgain();
        return await job();
      } finally {
        this.request = undefined;
        this.pendingJobs--;
      }
    });
    this.chain = p.catch(() => {});
    return p;
  }

  get(k: string): any {
    const row = this.ctx.storage.sql.exec('SELECT v FROM kv WHERE k = ?', k).toArray()[0];
    return row ? JSON.parse(row.v as string) : null;
  }

  put(k: string, v: unknown) {
    this.ctx.storage.sql.exec('INSERT OR REPLACE INTO kv (k, v) VALUES (?, ?)', k, JSON.stringify(v));
  }

  private del(k: string) {
    this.ctx.storage.sql.exec('DELETE FROM kv WHERE k = ?', k);
  }

  load(): MatchRecord | null {
    if (this.rec === undefined) {
      this.rec = this.get('rec');
      // The snapshot holds no log; the log is the action rows, with each undo row dropping the last move.
      if (this.rec) {
        const log: MatchRecord['log'] = [];
        for (const r of this.ctx.storage.sql.exec('SELECT kind, body FROM actions ORDER BY n').toArray())
          r.kind === 'undo' ? log.pop() : log.push(JSON.parse(r.body as string));
        this.rec.log = log;
      }
    }
    if (this.lobby === undefined) {
      this.lobby = this.rec ? null : this.get('lobby');
    }
    this.meta ??= this.get('meta') ?? {};
    return this.rec!;
  }

  private makeLobby(seat: SeatId | null): LobbyState {
    const lobby = this.lobby!;
    return {
      version: lobby.version,
      seat,
      seats: lobby.seats,
      bots: lobby.bots,
      seatNames: { ...(this.meta?.seatNames ?? {}) },
      ...(this.meta?.figures ? { figures: this.meta.figures } : {}),
      ...(lobby.turnSeconds !== undefined ? { turnSeconds: lobby.turnSeconds } : {}),
      ...(lobby.quick ? { pace: lobby.quick.pace, host: this.hostSeat() } : {}),
    };
  }

  /** Who runs the table: whoever has the first seat no bot has. While strangers gather, that seat may be empty, so it is the first one taken. */
  private hostSeat(): SeatId | null {
    const { seats, bots } = (this.rec ?? this.lobby)!;
    return seats.find((s) => !bots.includes(s) && (!this.lobby?.quick || !!this.meta?.seatNames?.[s])) ?? null;
  }

  private sendLobby(ws: WebSocket, seat: SeatId | null) {
    this.send(ws, { t: 'lobby', lobby: this.makeLobby(seat) });
    if (seat !== null) this.sendChatSettings(ws);
    const history = this.chatHistory(seat);
    if (history.length > 0) this.send(ws, { t: 'chat-history', messages: history });
    this.sendPresence(ws);
  }

  private get chat(): RoomChat {
    return this.meta?.chat ?? DEFAULT_CHAT;
  }

  private chatSettingsMessage(): ServerMessage {
    const { strangers, filter, reactionsOnly } = this.chat;
    return { t: 'chat-settings', settings: { filter: filter || strangers, filterLocked: strangers, reactionsOnly, ...(this.transcriber ? { voice: true as const } : {}) } satisfies ChatSettings };
  }

  /** Sent to one seat only when they aren't the usual ones (filter on, the host's to change, no voice notes), as an empty chat history isn't sent. */
  private sendChatSettings(ws: WebSocket) {
    const { strangers, filter, reactionsOnly } = this.chat;
    if (this.transcriber || (this.meta?.chat && (strangers || !filter || reactionsOnly))) this.send(ws, this.chatSettingsMessage());
  }

  /** Whether the table's filter refuses this name or message. */
  private refuses(text: string, kind: 'chat' | 'name' = 'chat'): boolean {
    return this.filterOn && isRefused(text, kind);
  }

  private get filterOn(): boolean {
    return this.chat.filter || this.chat.strangers;
  }

  private openSockets(): WebSocket[] {
    return (this.ctx.getWebSockets() as WebSocket[]).filter((ws) => ws.readyState <= 1 && !this.isLetGo(ws)); // not closing or closed
  }

  /** Ends a connection from this side. A client can ignore the close and go on sending, so the socket is marked first and `message` reads
   * nothing more from it. */
  private letGo(ws: WebSocket, code: number, reason: string) {
    (ws as any).serializeAttachment({ ...((ws as any).deserializeAttachment() as Attachment), letGo: true } satisfies Attachment);
    try {
      ws.close(code, reason);
    } catch {}
  }

  private isLetGo(ws: WebSocket): boolean {
    return ((ws as any).deserializeAttachment() as Attachment | null)?.letGo === true;
  }

  /** Who came to the table and isn't looking at it now, going by these sockets. One page on show is enough to be here. Someone who has
   * joined and not opened the table yet is left out: they are most likely on their way. */
  private absent(sockets: WebSocket[]): Record<SeatId, Absence> {
    const pages = new Map<SeatId, boolean>();
    for (const ws of sockets) {
      const { seat, away } = (ws as any).deserializeAttachment() as Attachment;
      if (seat !== null) pages.set(seat, pages.get(seat) || !away);
    }
    const bots = (this.rec ?? this.lobby)?.bots ?? [];
    const came = ((this.get('opened') ?? []) as SeatId[]).filter((s) => !bots.includes(s)).sort();
    return Object.fromEntries(came.filter((s) => !pages.get(s)).map((s) => [s, pages.has(s) ? 'away' : 'offline']));
  }

  /** To one socket only when there is somebody to name, as an empty chat history isn't sent. */
  private sendPresence(ws: WebSocket) {
    const absent = this.absent(this.openSockets());
    if (Object.keys(absent).length) this.send(ws, { t: 'presence', absent });
  }

  /** `seat` came, went, or hid its page: tells everyone who is here now, if `before` says otherwise. */
  private presenceChanged(seat: SeatId, before: Record<SeatId, Absence>, except?: WebSocket) {
    if (JSON.stringify(this.absent(this.openSockets())) === JSON.stringify(before)) return;
    this.presenceOwed = seat;
    this.payPresence(except);
  }

  private payPresence(except?: WebSocket) {
    if (this.presenceOwed !== null && this.within('presence', this.presenceOwed, PRESENCE_LIMIT)) this.tellPresence(except);
  }

  private tellPresence(except?: WebSocket) {
    this.presenceOwed = null;
    this.load();
    if (this.meta!.revoked) return;
    const sockets = this.openSockets();
    const absent = this.absent(sockets);
    for (const ws of sockets) if (ws !== except) this.send(ws, { t: 'presence', absent });
  }

  /** Bots have taken these seats. Told even when nobody is absent now, because these players may have been shown as absent until now. A
   * player who never opened the table was never shown. */
  private botsSat(seats: SeatId[]) {
    const opened = (this.get('opened') ?? []) as SeatId[];
    if (seats.some((s) => opened.includes(s))) this.tellPresence();
  }

  /** Counts one more of `kind` from this seat, or says that it has had its share for now. */
  private within(kind: string, seat: SeatId, { count, ms }: { count: number; ms: number }): boolean {
    const now = Date.now();
    const key = `${kind}:${seat}`;
    const recent = (this.recentTimes.get(key) ?? []).filter((t) => t > now - ms);
    const room = recent.length < count;
    if (room) recent.push(now);
    this.recentTimes.set(key, recent);
    return room;
  }

  /** Passes a hand on to everyone else, at once: it never waits behind a move, or holds one up. It is not kept or logged anywhere. */
  private handSent(ws: WebSocket, seat: SeatId, msg: { t: HandMoment['t'] }) {
    const table = this.load() ?? this.lobby;
    if (!table || this.meta!.revoked || !table.seats.includes(seat) || table.bots.includes(seat)) return;
    const hand = readHand(msg);
    // Taking a hand away always gets through, or it would stay up. It counts once for each time the hand went up, so it can't be a flood.
    if (hand?.t === 'touch' && !hand.at) {
      if (!this.handsUp.delete(seat)) return;
    } else if (!(msg.t === 'touch' ? this.within('touch', seat, TOUCH_LIMIT) : this.within('call', seat, CALL_LIMIT))) return;
    if (!hand) return this.send(ws, { t: 'error', error: BAD_HAND });
    if (hand.t === 'touch' && hand.at) this.handsUp.add(seat);
    let shown: HandShown;
    if (hand.t === 'raise' || hand.t === 'shake' || hand.t === 'nudge') {
      const does = hand.t === 'raise' ? this.raise(seat, hand.hides ?? []) : hand.t === 'shake' ? this.shake(seat, hand.power) : this.nudge(seat, hand.to);
      if (typeof does === 'number') return this.send(ws, { t: 'rest', what: hand.t, ms: does });
      shown = does;
    } else shown = hand;
    const all = shown !== hand || hand.t === 'raise' || hand.t === 'nudge';
    const payload = JSON.stringify({ t: 'hand', seat, hand: shown } satisfies ServerMessage);
    for (const other of this.ctx.getWebSockets() as WebSocket[]) {
      if (other === ws && !all) continue;
      try {
        other.send(payload);
      } catch {}
    }
  }

  // Each of these gives what the table sees, or how long until this player may try again.

  private raise(seat: SeatId, hides: SeatId[]): HandShown | number {
    const now = Date.now();
    if (!this.within('raise', seat, RAISE_LIMIT)) return this.recentTimes.get(`raise:${seat}`)![0] + RAISE_LIMIT.ms - now;
    const bots = (this.rec ?? this.lobby)!.bots;
    // Two players of whom one hides the other don't meet. Neither is told, and both hands stay up for somebody else.
    const other = [...this.raised].find(([s, up]) => s !== seat && up.until > now && !bots.includes(s) && !hides.includes(s) && !up.hides.includes(seat))?.[0];
    if (other === undefined) {
      this.raised.set(seat, { until: now + RAISE_MS, hides });
      return { t: 'raise' };
    }
    this.raised.delete(other);
    this.raised.delete(seat);
    return { t: 'five', with: other };
  }

  private shake(seat: SeatId, power: number): HandShown | number {
    const now = Date.now();
    const { at = -Infinity, by = {} } = this.meta!.shaken ?? {};
    const wait = Math.max(at + TABLE_REST_MS, (by[seat] ?? -Infinity) + SHAKE_REST_MS) - now;
    if (wait > 0) return wait;
    this.meta = { ...this.meta, shaken: { at: now, by: { ...by, [seat]: now } } };
    this.put('meta', this.meta);
    return { t: 'shake', power, seed: Math.floor(Math.random() * 1e6) };
  }

  private nudge(seat: SeatId, to: SeatId): HandShown | number {
    const { asking, dueSince = {}, nudged = {} } = this.meta!;
    // A nudge that lands would say who has an answer to give.
    if (asking) return 0;
    const since = this.rec && to !== seat && !this.rec.bots.includes(to) ? dueSince[to] : undefined;
    if (since === undefined || nudged[to] === since) return 0;
    const wait = since + NUDGE_AFTER_MS - Date.now();
    if (wait > 0) return wait;
    this.meta = { ...this.meta, nudged: { ...nudged, [to]: since } };
    this.put('meta', this.meta);
    return { t: 'nudge', to };
  }

  /** A page came on show or was hidden. Kept with the socket, so it lasts as long as the connection and no longer. */
  private pageShown(ws: WebSocket, seat: SeatId, status: unknown) {
    if (status !== 'here' && status !== 'away') return this.send(ws, { t: 'error', error: 'Say either here or away.' });
    this.load();
    const before = this.absent(this.openSockets());
    const { away: _, ...kept } = (ws as any).deserializeAttachment() as Attachment;
    (ws as any).serializeAttachment(status === 'away' ? { ...kept, away: true } : kept);
    this.presenceChanged(seat, before);
    if (status === 'here') this.visits(seat);
  }

  /** Remembers who has come by while a question is open. Only somebody away all that time loses their seat over it. */
  private visits(seat: SeatId) {
    const { asking, visited = [] } = this.meta!;
    if (!asking || visited.includes(seat)) return;
    this.meta = { ...this.meta, visited: [...visited, seat] };
    this.put('meta', this.meta);
  }

  /** A player chooses the figure at their seat, at any time. */
  private async figureChosen(ws: WebSocket, seat: SeatId, figure: unknown, rec: MatchRecord | null) {
    if (!isFigureId(figure)) return this.send(ws, { t: 'error', error: 'Choose one of the figures.' });
    if (!(rec ?? this.lobby!).seats.includes(seat) || this.meta!.figures?.[seat] === figure) return;
    if (!this.within('figure', seat, FIGURE_LIMIT)) return this.send(ws, { t: 'error', error: 'Wait a moment before changing your figure again.' });
    this.meta = { ...this.meta, figures: { ...this.meta!.figures, [seat]: figure } };
    this.put('meta', this.meta);
    this.invalidatePublicFrame();
    if (!rec) return this.broadcastLobby();
    // The figure is kept, and the rules' own words about a view that failed are for nobody.
    await this.broadcast(this.host(rec.version), rec, rec).catch((e) => this.log('frames-not-sent', { op: 'figure', ...fault(e) }));
  }

  /** The figures once somebody joins `seat`. Without a choice of their own, they get the one they had at the last table if they are `back` from
   * it, and never another player's. */
  private figuresWith(seat: SeatId, chosen: unknown, back = false): Meta['figures'] {
    const figure = isFigureId(chosen) ? chosen : back ? this.meta?.lastFigures?.[seat] : undefined;
    const left = Object.entries(this.meta?.figures ?? {}).filter(([s]) => s !== seat);
    if (figure) left.push([seat, figure]);
    return left.length ? Object.fromEntries(left) : undefined;
  }

  /** Takes these seats' figures back, for whoever sits there next. The caller saves `meta`. */
  private dropFigures(seats: SeatId[]) {
    for (const seat of seats) {
      if (!this.meta?.figures?.[seat]) continue;
      this.meta = { ...this.meta, figures: this.figuresWith(seat, null) };
      this.invalidatePublicFrame();
    }
  }

  private broadcastLobby() {
    for (const ws of this.ctx.getWebSockets() as WebSocket[]) {
      const { seat } = (ws as any).deserializeAttachment() as { seat: SeatId | null };
      this.send(ws, { t: 'lobby', lobby: this.makeLobby(seat) });
    }
  }

  /** Human seats nobody has joined yet. */
  private openSeats(): SeatId[] {
    return this.lobby!.seats.filter((s) => !this.lobby!.bots.includes(s) && !this.meta?.seatNames?.[s]);
  }

  /** Starts the match. The commit that saves it is what ends the lobby, so a failure before then leaves the table waiting. */
  private async startFromLobby(bots: SeatId[]): Promise<{ ok: true; rec: MatchRecord } | { ok: false; refusal: Response }> {
    const host = this.host(this.lobby!.version);
    const taken = bots.filter((s) => !this.lobby!.bots.includes(s));
    try {
      const settled = await this.bots(host, await startMatch(host, { ...this.lobby!, bots }));
      this.dropFigures(taken); // saved with the match
      const { quick } = this.lobby!;
      if (quick) this.meta = { ...this.meta, firstMoves: { seconds: quick.firstMoveSeconds, seats: settled.rec.seats.filter((s) => !settled.rec.bots.includes(s)) } };
      await this.commit(host, null, settled.rec, settled.status);
      await this.broadcast(host, null, settled.rec);
      this.botsSat(taken);
    } catch (e) {
      if (!this.rec) return { ok: false, refusal: refused(e) };
      this.log('frames-not-sent', { op: 'start', ...fault(e) });
      // Whoever missed the first frame still shows the waiting table; a client that reconnects gets its frame.
      for (const ws of this.ctx.getWebSockets() as WebSocket[]) this.letGo(ws, 1011, 'match started');
    }
    return { ok: true, rec: this.rec! };
  }

  /** A player leaves before the match: a bot will play their seat. If everyone left has joined, the match starts. */
  private async leaveLobby(seat: SeatId, reason = 'You left this table.'): Promise<Response> {
    if (!this.lobby!.seats.includes(seat) || this.lobby!.bots.includes(seat))
      return Response.json({ error: 'That seat has already left the table.' }, { status: 409 });
    if (this.lobby!.quick) {
      if (!this.meta?.seatNames?.[seat]) return Response.json({ error: 'That seat has already left the table.' }, { status: 409 });
      this.releaseSeats([seat], reason);
      this.broadcastLobby();
      await this.report(this.waitingReport());
      return Response.json({ seq: 0, seat, bots: this.lobby!.bots, released: true });
    }
    const { [seat]: _, ...seatNames } = this.meta?.seatNames ?? {};
    this.lobby = { ...this.lobby!, bots: [...this.lobby!.bots, seat] };
    // Owed until the catalogue hears it, like a commit's report: this player's token must stop working there too.
    const report = JSON.stringify({ tableId: this.meta!.tableId, bots: this.lobby.bots });
    this.dropFigures([seat]);
    this.meta = { ...this.meta, seatNames, unreported: report };
    this.put('lobby', this.lobby);
    this.put('meta', this.meta);
    this.closeSeat(seat, 'You left this table.');
    this.botsSat([seat]);
    const { seats, bots } = this.lobby;
    if (bots.length < seats.length && !this.openSeats().length) {
      const started = await this.startFromLobby(bots);
      if (started.ok) return Response.json({ seq: started.rec.seq, seat, bots: started.rec.bots });
      // The player has left either way. Whoever hosts now can still start the match by hand.
    }
    this.broadcastLobby();
    await this.report(report);
    return Response.json({ seq: 0, seat, bots });
  }

  /** What the catalogue is told of a table that waits. */
  private waitingReport(): string {
    return JSON.stringify({ tableId: this.meta!.tableId, bots: this.lobby!.bots, ...(this.meta!.released ? { released: this.meta!.released } : {}) });
  }

  /** Opens these seats again, for whoever comes next. Nothing of the player who had one stays with it. */
  private releaseSeats(seats: SeatId[], reason: string) {
    const { seatNames = {}, came = {}, released = [] } = this.meta!;
    this.dropFigures(seats);
    const others = <T>(of: Record<SeatId, T>) => Object.fromEntries(Object.entries(of).filter(([s]) => !seats.includes(s)));
    this.meta = { ...this.meta, seatNames: others(seatNames), came: others(came), released: [...released, ...seats.filter((s) => came[s]).map((s) => ({ seat: s, joined: came[s].joined }))] };
    this.meta.unreported = this.waitingReport();
    this.put('meta', this.meta);
    this.put('opened', ((this.get('opened') ?? []) as SeatId[]).filter((s) => !seats.includes(s)));
    for (const ws of this.openSockets()) {
      if (!seats.includes(((ws as any).deserializeAttachment() as Attachment).seat!)) continue;
      this.send(ws, { t: 'revoked', reason, kind: 'released' });
      this.letGo(ws, 4410, 'released');
    }
    this.tellPresence();
  }

  /** The players who have had no page open for a while. One who has only just sat down is on their way. */
  private goneSeats(ms: (seat: SeatId) => number | null): SeatId[] {
    const here = new Set(this.openSockets().map((ws) => ((ws as any).deserializeAttachment() as Attachment).seat));
    return Object.entries(this.meta?.came ?? {}).filter(([s, { seen }]) => !here.has(s) && Date.now() - seen > (ms(s) ?? Infinity)).map(([s]) => s);
  }

  /** The game's own clock for this turn, or else the table's. */
  private turnClock(status: Status): number | null {
    return status.turnSeconds !== undefined ? status.turnSeconds : (this.meta!.turnSeconds ?? null);
  }

  /** How long the next turn may take. Until everyone due has made a first move, those who aren't at the table have less. */
  private clockFor(status: Status, bots: SeatId[]): { seconds: number | null; first: boolean } {
    const seconds = this.turnClock(status);
    const { firstMoves } = this.meta!;
    if (!firstMoves || status.outcome || !this.notArrived(status, bots).length) return { seconds, first: false };
    return { seconds: Math.min(firstMoves.seconds, seconds || Infinity), first: true };
  }

  /** The players due to move who never have, and have no page on show. Everyone asked something counts, as a short clock or a lost seat would
   * otherwise say who has an answer to give. */
  private notArrived({ activeSeats }: Status, bots: SeatId[]): SeatId[] {
    const looking = this.seatsLooking();
    return activeSeats.filter((s) => this.meta!.firstMoves?.seats.includes(s) && !bots.includes(s) && !looking.has(s));
  }

  host(version: string): GameHost {
    const call = async (op: string, args: object, cpuMs?: number): Promise<any> => {
      let res: Response;
      let body: { value?: string; error?: string; code?: string };
      try {
        res = await this.env.SANDBOX.fetch('http://sandbox/run', { method: 'POST', body: JSON.stringify({ version, op, args: JSON.stringify(args), cpuMs }) });
        body = await res.json();
      } catch (e) {
        this.log('rules-failed', { version, op, ...fault(e), reason: 'host' });
        throw new RulesError(503);
      }
      if (!res.ok) this.log('rules-failed', { version, op, status: res.status, reason: body.code });
      if (!res.ok) throw new RulesError(res.status, body.error, body.code);
      return JSON.parse(body.value!);
    };
    return {
      // Setup and bots are the room's own one-off work, not a player's move, so they get the larger budget.
      setup: (seats, rngSeed, options) => call('setup', { seats, rngSeed, options }, BOT_CPU_MS),
      apply: (state, seat, move, rngSeed) => call('apply', { state, seat, move, rngSeed }),
      view: (state, seat) => call('view', { state, seat }),
      status: (state) => call('status', { state }),
      bot: (state, seat, rngSeed, difficulty) => call('bot', { state, seat, rngSeed, ...(difficulty ? { difficulty } : {}) }, BOT_CPU_MS),
      abandon: (state, seat) => call('abandon', { state, seat }),
    };
  }

  /** Bots move until a human must act. A bot the sandbox refuses stalls the table rather than losing the human's move.
   * `steps` is the match before them and after each of their moves. The room's job goes on through a second try, so nothing comes between. */
  async bots(host: GameHost, rec: MatchRecord, initialStatus?: Status): Promise<{ rec: MatchRecord; status?: Status; steps: MatchRecord[] }> {
    let status = initialStatus;
    const play = async () => playBotsInSteps(host, rec, MAX_BOT_MOVES, status ??= await host.status(rec.state));
    try {
      return await play().catch(async (e) => {
        if (!(e instanceof RulesError && e.status >= 500)) throw e;
        // With no status, others may still have to answer a question. A wait would tell them that an answer came in, so ask again at once.
        if (status || !this.meta!.asking) await scheduler.wait(RETRY_MS);
        return play();
      });
    } catch (e) {
      this.log('bots-stalled', { seq: rec.seq, ...fault(e) });
      return { rec, status, steps: [rec] };
    }
  }

  /** Plays on from here if the match waits for no player: a hold is over, or the bots stalled. */
  private async goOn(host: GameHost, rec: MatchRecord) {
    const settled = await this.bots(host, rec);
    if (settled.rec === rec) return;
    await this.commitWithTimeouts(host, rec, settled.rec, settled.status);
    await this.broadcastSteps(host, rec, settled.steps);
  }

  /** Persists `next` (new action rows plus a log-free snapshot) in one synchronous block, so it commits atomically,
   * then reports it to the playtest analytics (R-6). Only a commit reports, so an idle room still writes nothing. */
  async commit(host: GameHost, prev: MatchRecord | null, next: MatchRecord, knownStatus?: Status, prevStatus?: Status) {
    return this.commitWithTimeouts(host, prev, next, knownStatus, prevStatus);
  }

  private async commitWithTimeouts(
    host: GameHost,
    prev: MatchRecord | null,
    next: MatchRecord,
    knownStatus?: Status,
    prevStatus?: Status,
    timeoutUpdates?: { clear?: SeatId[]; record?: SeatId[] },
  ) {
    const status = knownStatus ?? await host.status(next.state);
    const { outcome } = status;
    const over = !!outcome;
    const sql = this.ctx.storage.sql;
    const old = prev?.log ?? [];
    let k = 0;
    while (k < old.length && k < next.log.length && old[k] === next.log[k]) k++;
    for (const e of old.slice(k).reverse()) sql.exec('INSERT INTO actions (seq, kind, body) VALUES (?, ?, ?)', e.seq, 'undo', JSON.stringify({ seat: e.seat }));
    for (const e of next.log.slice(k)) sql.exec('INSERT INTO actions (seq, kind, body) VALUES (?, ?, ?)', e.seq, e.kind ?? 'move', JSON.stringify(e));
    this.put('rec', { ...next, log: [] }); // the log is already in the action rows above
    if (this.lobby) {
      this.del('lobby');
      this.lobby = null;
    }
    const undone = k < old.length;
    if (undone) {
      const was = this.meta!.rewritten;
      const [from, to] = [k ? old[k - 1].seq : 0, old.at(-1)!.seq];
      this.meta = { ...this.meta, rewritten: { from: Math.min(from, was?.from ?? from), to: Math.max(to, was?.to ?? to) } };
    }
    if (timeoutUpdates) this.applyTimeoutUpdates(timeoutUpdates);
    const moved = new Set(next.log.slice(k).map((e) => e.seat));
    const answered = next.log.slice(k).some((e) => e.kind === 'answers');
    const now = Date.now();
    // Answers don't count as anybody's first move, as the clock would say who gave one.
    if (this.meta!.firstMoves) {
      const seats = this.meta!.firstMoves.seats.filter((s) => !moved.has(s) && !next.bots.includes(s));
      this.meta = { ...this.meta, firstMoves: seats.length && !over ? { seconds: this.meta!.firstMoves.seconds, seats } : undefined };
    }
    const { seconds: effectiveTurnSeconds, first } = this.clockFor(status, next.bots);
    if (this.meta!.firstMoves) this.meta = { ...this.meta, firstMoves: { ...this.meta!.firstMoves, running: first } };
    const due = over ? [] : status.activeSeats.filter((s) => !next.bots.includes(s));
    const asking = !!status.asking && !over;
    this.meta = { ...this.meta, asking: asking || undefined, visited: asking ? (answered ? undefined : this.meta!.visited) ?? [...this.seatsLooking()] : undefined };
    this.meta = { ...this.meta, dueSince: Object.fromEntries(due.map((s) => [s, moved.has(s) || undone || answered ? now : (this.meta!.dueSince?.[s] ?? now)])) };
    // Saved with the match, before any wait: a room that stops here still owes this report when it wakes.
    const report = JSON.stringify({ tableId: this.meta!.tableId, moves: next.log.length, winners: outcome?.winners ?? null, scores: outcome?.scores ?? null, bots: next.bots, here: this.seatsLooking().size, ...(this.meta!.released ? { released: this.meta!.released } : {}) });
    this.meta = { ...this.meta, came: undefined, unreported: report };
    this.put('meta', this.meta);
    this.rec = next;
    this.invalidatePublicFrame();
    const nextPhase = status.phaseKey;
    const nowMs = Date.now();
    let priorStatusResolved = prevStatus;
    const getPriorStatus = async () => {
      if (!priorStatusResolved && prev) priorStatusResolved = await host.status(prev.state);
      return priorStatusResolved;
    };
    if (over || !effectiveTurnSeconds) {
      await this.ctx.storage.deleteAlarm();
      if (this.meta!.timerPhase !== undefined || this.meta!.timerSeconds !== null || this.meta!.turnDeadlineMs !== undefined || this.meta!.alarmStage !== undefined) {
        this.meta = { ...this.meta, timerPhase: undefined, timerSeconds: null, turnDeadlineMs: undefined, alarmStage: undefined, warningSentDeadlineMs: undefined };
        this.put('meta', this.meta);
      }
    } else {
      const { hold } = this.meta!;
      const currentAlarm = hold ? hold.then : await this.ctx.storage.getAlarm();
      const hasRunningAlarm = currentAlarm !== null && currentAlarm > nowMs;
      let preserve = false;
      if (prev && hasRunningAlarm && this.meta!.timerSeconds === effectiveTurnSeconds) {
        if (nextPhase !== undefined) {
          preserve = this.meta!.timerPhase === nextPhase;
        } else if (next.log.length > prev.log.length && !answered) { // a turn that comes of a question is a new one
          const prior = (await getPriorStatus())!;
          preserve =
            status.activeSeats.length > 0 &&
            status.activeSeats.length < prior.activeSeats.length &&
            status.activeSeats.every((s) => prior.activeSeats.includes(s));
        }
      }
      const warningMinSeconds = Number(this.env.PUSH_WARNING_MIN_SECONDS) || PRE_TIMEOUT_MIN_SECONDS;
      const preservedDeadline = this.meta!.turnDeadlineMs ?? currentAlarm;
      const schedule = preserve && preservedDeadline !== null
        ? { deadlineMs: preservedDeadline, alarmAtMs: currentAlarm!, alarmStage: this.meta!.alarmStage ?? ('timeout' as const) }
        : computeAlarmSchedule(effectiveTurnSeconds, nowMs, warningMinSeconds);
      if (!preserve || hold) {
        await this.ctx.storage.setAlarm(schedule.alarmAtMs);
      }
      if (
        this.meta!.timerPhase !== nextPhase ||
        this.meta!.timerSeconds !== effectiveTurnSeconds ||
        this.meta!.turnDeadlineMs !== schedule.deadlineMs ||
        this.meta!.alarmStage !== schedule.alarmStage
      ) {
        this.meta = {
          ...this.meta,
          timerPhase: nextPhase,
          timerSeconds: effectiveTurnSeconds,
          turnDeadlineMs: schedule.deadlineMs,
          alarmStage: schedule.alarmStage,
          ...(preserve ? {} : { warningSentDeadlineMs: undefined }),
        };
        this.put('meta', this.meta);
      }
    }
    await this.armHold(asking && !answered);
    this.invalidatePublicFrame();
    await this.report(report);
    if (!over) {
      const activeHumans = playersDue(next, status);
      if (activeHumans.length) {
        const looking = this.seatsLooking();
        const notLooking = activeHumans.filter((s) => !looking.has(s));
        if (notLooking.length) {
          try {
            const prior = await getPriorStatus();
            const priorActive = prior ? playersDue(prev!, prior) : []; // one who was asked and had no choice has not been told of a turn yet
            const newlyActive = notLooking.filter((s) => !priorActive.includes(s));
            if (newlyActive.length) {
              this.called = newlyActive;
              this.notifyPush('turn', newlyActive);
            }
          } catch (e) {
            this.log('push-failed', { op: 'turn', ...fault(e) });
          }
        }
      }
    }
  }

  /** Rings the room at the end of a hold, if its clock would not ring before that. A question that has closed needs none. */
  private async armHold(open: boolean) {
    const { hold } = this.meta!;
    if (!hold) return;
    const then = open ? await this.ctx.storage.getAlarm() : null;
    this.meta = { ...this.meta, hold: open ? { ...hold, then } : undefined };
    this.put('meta', this.meta);
    if (open && (then === null || then > hold.until)) await this.ctx.storage.setAlarm(hold.until);
  }

  /** Keeps answers to an open question, or that it may close now. Nothing is told of it: the match has not moved. */
  private keep(rec: MatchRecord) {
    this.put('rec', { ...rec, log: [] });
    this.rec = rec;
  }

  /** Tells the catalogue about a commit, or a seat left before the match. More than a statistic: a seat a bot took over loses its player's token there.
   * So a report that fails is kept, and sent again before the room's next job. */
  private async report(body: string) {
    let sent = false;
    try {
      const res = await this.env.TELEMETRY.fetch('http://telemetry/commit', { method: 'POST', body });
      sent = res.ok;
      if (!sent) this.log('report-failed', { op: 'commit', status: res.status });
    } catch (e) {
      this.log('report-failed', { op: 'commit', ...fault(e) });
    }
    const unreported = sent ? undefined : body;
    if (this.meta!.unreported === unreported) return;
    this.meta = { ...this.meta, unreported, ...(sent ? { released: undefined } : {}) }; // jobs run one at a time, so this report named them all
    this.put('meta', this.meta);
  }

  private async reportAgain() {
    this.load();
    if (this.meta!.unreported) await this.report(this.meta!.unreported);
  }

  /** Seats with a page on show, which tells its player when it is their turn. A phone keeps the connection of a page it has put away, so an
   * open socket alone is not enough: its player needs the alert. */
  seatsLooking(): Set<SeatId> {
    const looking = new Set<SeatId>();
    for (const ws of this.openSockets()) {
      const { seat, away } = (ws as any).deserializeAttachment() as Attachment;
      if (seat !== null && !away) looking.add(seat);
    }
    return looking;
  }

  notifyPush(kind: RoomAlertKind, seats: SeatId[], remainingMs?: number): void {
    if (!seats.length || !this.meta?.tableId) return;
    const body = JSON.stringify({ tableId: this.meta.tableId, kind, seats, ...(remainingMs !== undefined ? { remainingMs } : {}) });
    const { request } = this;
    const work = this.env.TELEMETRY.fetch('http://telemetry/push', { method: 'POST', body })
      .then((res) => {
        if (!res.ok) this.log('push-failed', { request, op: kind, status: res.status });
      })
      .catch((e) => {
        this.log('push-failed', { request, op: kind, ...fault(e) });
      });
    this.ctx.waitUntil?.(work);
  }

  /** At a table strangers can find: tells the players who were waiting, and aren't looking, that somebody came. Whoever is due to move
   * gets that alert instead. */
  private tellWaiting(kind: 'seated' | 'started', waiting: SeatId[]) {
    if (!this.chat.strangers) return;
    const looking = this.seatsLooking();
    this.notifyPush(kind, waiting.filter((s) => !looking.has(s) && !this.called.includes(s)));
  }

  /** Of these players, those who haven't been told yet that so many are here. Without this, someone who sits down and leaves again and
   * again would call them each time. */
  private notYetTold(waiting: SeatId[]): SeatId[] {
    const seated = Object.keys(this.meta!.seatNames ?? {}).length;
    const came = { ...this.meta!.came };
    const news = waiting.filter((s) => came[s] && (came[s].told ?? 0) < seated);
    for (const s of news) came[s] = { ...came[s], told: seated };
    this.meta = { ...this.meta, came };
    return news;
  }

  send(ws: WebSocket, msg: ServerMessage) {
    try {
      ws.send(JSON.stringify(msg));
    } catch {} // the socket closed while the room was working
  }

  timedOutSeats(rec: MatchRecord): SeatId[] {
    const { timeouts = {}, dueSince = {}, turnDeadlineMs } = this.meta ?? {};
    const stalled = Date.now() - STALLED_MS;
    return rec.seats.filter((s) => !rec.bots.includes(s) && (timeouts[s] > 0 || (turnDeadlineMs === undefined && dueSince[s] <= stalled)));
  }

  private applyTimeoutUpdates(updates: { clear?: SeatId[]; record?: SeatId[] }): boolean {
    const timeouts: Record<SeatId, number> = { ...(this.meta?.timeouts ?? {}) };
    let changed = false;
    for (const seat of updates.clear ?? []) {
      if (timeouts[seat]) {
        delete timeouts[seat];
        changed = true;
      }
    }
    for (const seat of updates.record ?? []) {
      timeouts[seat] = (timeouts[seat] ?? 0) + 1;
      changed = true;
    }
    if (!changed) return false;
    this.meta = { ...this.meta, timeouts: Object.keys(timeouts).length ? timeouts : undefined };
    this.invalidatePublicFrame();
    return true;
  }

  private async rescheduleAlarm(seconds: number | null | undefined) {
    if (this.meta?.revoked || !seconds || seconds <= 0) return;
    const delaySeconds = Math.max(1, seconds);
    const deadline = Date.now() + delaySeconds * 1000;
    await this.ctx.storage.setAlarm(deadline);
    if (this.meta!.turnDeadlineMs !== deadline || this.meta!.alarmStage !== 'timeout') {
      this.meta = { ...this.meta, turnDeadlineMs: deadline, alarmStage: 'timeout' };
      this.put('meta', this.meta);
      this.invalidatePublicFrame();
    }
  }

  recordTimeout(seat: SeatId) {
    if (this.applyTimeoutUpdates({ record: [seat] })) this.put('meta', this.meta);
  }

  clearTimeout(seat: SeatId) {
    if (this.applyTimeoutUpdates({ clear: [seat] })) this.put('meta', this.meta);
  }

  /** A bot plays this seat from now on: its player's connections end, with the reason. */
  private closeSeat(seat: SeatId, reason: string) {
    for (const ws of this.ctx.getWebSockets() as WebSocket[]) {
      const att = (ws as any).deserializeAttachment() as { seat: SeatId | null } | null;
      if (att?.seat === seat) {
        this.send(ws, { t: 'revoked', reason, kind: 'bot_takeover' });
        this.letGo(ws, 4410, 'abandoned');
      }
    }
  }

  async abandonSeat(host: GameHost, rec: MatchRecord, seat: SeatId, events: GameEvent[], closeReason: string) {
    let res;
    let open = false;
    try {
      res = await act(host, rec, seat, { kind: 'abandon' }, events);
      // The game may have called the question off, and then there is nothing to hold.
      if (res.ok && this.meta!.asking) open = !!(await host.status(res.rec.state)).asking;
    } catch (e) {
      if (e instanceof RulesError) return { ok: false as const, status: e.status === 503 ? 503 : 422, error: e.message };
      throw e;
    }
    if (!res.ok) return { ok: false as const, status: 409, error: res.error };
    if (open) {
      res.rec.hold = true;
      if (!this.meta!.hold) this.meta = { ...this.meta, hold: { until: Date.now() + HOLD_MS, then: await this.ctx.storage.getAlarm() } }; // saved with the match
    }
    const settled = await this.bots(host, res.rec);
    this.dropFigures([seat]); // saved with the match
    await this.commitWithTimeouts(host, rec, settled.rec, settled.status, undefined, { clear: [seat] });
    this.closeSeat(seat, closeReason);
    try {
      await this.broadcastSteps(host, rec, settled.steps);
    } finally {
      this.botsSat([seat]);
    }
    return { ok: true as const, seq: settled.rec.seq, bots: settled.rec.bots };
  }

  private invalidatePublicFrame() {
    this.publicFrameCache = null;
    this.replayCache = null;
  }

  private getCachedPublicFrame(): Frame | null {
    if (!this.publicFrameCache || !this.rec || this.meta?.revoked) return null;
    if (this.publicFrameCache.seq !== this.rec.seq) return null;
    const frame = this.publicFrameCache.frame;
    return this.meta?.turnDeadlineMs !== undefined ? { ...frame, serverNowMs: Date.now() } : frame;
  }

  private loadPublicFrame(): Promise<{ rec: MatchRecord | null; revoked: boolean; frame: Frame | null }> {
    if (!this.pendingPublicFrame) {
      this.pendingPublicFrame = this.run(async () => {
        const rec = this.load();
        if (!rec) return { rec: null, revoked: !!this.meta!.revoked, frame: null };
        if (this.meta!.revoked) return { rec, revoked: true, frame: null };
        const frame = this.getCachedPublicFrame() ?? await this.makeFrame(this.host(rec.version), rec, null);
        return { rec, revoked: false, frame };
      }).finally(() => {
        this.pendingPublicFrame = null;
      });
    }
    return this.pendingPublicFrame;
  }

  /** Calls these seats Seat 1, Seat 2 and so on, everywhere this room keeps a name, and takes back their figures. */
  private dropNames(seats: SeatId[]) {
    this.dropFigures(seats);
    const names = { ...this.meta?.seatNames };
    let starter = this.meta?.rematchInitiatedBy;
    for (const seat of seats) {
      if (!names[seat]) continue;
      if (starter === names[seat]) starter = seatLabel(seat);
      names[seat] = seatLabel(seat);
    }
    this.meta = { ...this.meta, seatNames: names, ...(starter ? { rematchInitiatedBy: starter } : {}) };
    this.put('meta', this.meta);
    this.invalidatePublicFrame();
  }

  private lastChatRow(): number {
    return Number(this.ctx.storage.sql.exec('SELECT COALESCE(MAX(n), 0) AS n FROM chat').toArray()[0].n);
  }

  /** Hides what this seat's player has said, and returns how many messages that was. Their recordings are deleted at once: only the words
   * can still be reported. */
  private hideChat(seat: SeatId): number {
    this.chatOwner.set(seat, (this.chatOwner.get(seat) ?? 0) + 1);
    const { sql } = this.ctx.storage;
    const from = this.meta?.passedOn?.[seat] ?? 0;
    const n = Number(sql.exec('SELECT COUNT(*) AS n FROM chat WHERE seat = ? AND n > ? AND hidden IS NULL', seat, from).toArray()[0].n);
    if (n) sql.exec('UPDATE chat SET hidden = ? WHERE seat = ? AND n > ? AND hidden IS NULL', Date.now(), seat, from);
    sql.exec('DELETE FROM recordings WHERE id IN (SELECT id FROM chat WHERE seat = ? AND n > ?)', seat, from);
    sql.exec('DELETE FROM refused WHERE seat = ?', seat);
    this.matchRecordings();
    return n;
  }

  /** What stands at this table. The sweep erases it only if this has not changed since it asked. */
  private stands(): string {
    const { bots, seats } = this.rec ?? this.lobby!;
    return JSON.stringify([!!this.rec, this.rec?.seq, this.rec?.log.length, bots, seats.filter((s) => this.meta?.seatNames?.[s])]);
  }

  /** Shows everyone here the names and chat as they now stand. */
  private async showForgotten(rec: MatchRecord | null) {
    if (this.meta!.revoked) return;
    for (const ws of this.openSockets()) this.send(ws, { t: 'chat-history', messages: this.chatHistory(((ws as any).deserializeAttachment() as Attachment).seat) });
    if (!rec) return this.broadcastLobby();
    await this.broadcast(this.host(rec.version), rec, rec).catch((e) => this.log('frames-not-sent', { op: 'names', ...fault(e) })); // the rules may be failing
  }

  /** Deletes everything this room holds. */
  private async erase() {
    for (const ws of this.ctx.getWebSockets() as WebSocket[]) {
      this.send(ws, { t: 'revoked', reason: 'This table was deleted after a long time without a move.' });
      this.letGo(ws, 4410, 'deleted');
    }
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
    this.erased = true;
    this.rec = null;
    this.lobby = null;
    this.meta = {};
    this.invalidatePublicFrame();
  }

  /** A public frame over HTTP. Like spectators' sockets, reads share one frame and never crowd out a player's move. */
  private async spectate(afterSeq: string | null): Promise<Response> {
    if (!this.load() && this.lobby) return Response.json({ phase: 'waiting', ...this.makeLobby(null), legalMoves: [] });
    let frame = this.getCachedPublicFrame();
    if (!frame) {
      if (!this.pendingPublicFrame && this.pendingJobs >= MAX_SPECTATOR_PENDING_JOBS)
        return Response.json({ error: 'The room is busy. Please try again shortly.' }, { status: 503 });
      try {
        const loaded = await this.loadPublicFrame();
        if (!loaded.rec) return Response.json({ error: 'No such table.' }, { status: 404 });
        if (!loaded.frame) return Response.json({ error: `This game version was withdrawn: ${this.meta!.revoked}` }, { status: 410 });
        frame = loaded.frame;
      } catch (e) {
        return refused(e);
      }
    }
    const after = afterSeq !== null && /^\d+$/.test(afterSeq) ? Number(afterSeq) : null;
    const gone = this.meta?.rewritten;
    // The whole log, unless the reader's part of it still stands.
    if (after === null || after > frame.seq || (gone && after > gone.from && after <= gone.to)) return Response.json(frame);
    return Response.json({ ...frame, log: frame.log.filter((e) => e.seq > after) });
  }

  private countSpectators(): number {
    let count = 0;
    for (const ws of this.ctx.getWebSockets() as WebSocket[]) {
      const att = (ws as any).deserializeAttachment() as { seat?: SeatId | null } | null;
      if (att?.seat === null) count++;
    }
    return count;
  }

  async makeFrame(host: GameHost, rec: MatchRecord, seat: SeatId | null, serverNowMs = Date.now(), opts?: { logAfterSeq?: number }) {
    const turnDeadlineMs = this.meta?.turnDeadlineMs;
    const timedOutSeats = this.timedOutSeats(rec);
    const rev = seat === null ? {} : { rev: this.rev }; // read before the wait, so it is never newer than the board
    const made = await frameFor(host, rec, seat, {
      ...opts,
      ...(turnDeadlineMs !== undefined ? { serverNowMs, turnDeadlineMs } : {}),
      ...(timedOutSeats.length ? { timedOutSeats } : {}),
      ...(this.meta?.seatNames ? { seatNames: this.meta.seatNames } : {}),
      ...(this.meta?.figures ? { figures: this.meta.figures } : {}),
    });
    const frame: Frame = { ...made, ...rev };
    if (seat === null && opts?.logAfterSeq === undefined && this.rec === rec && !this.meta?.revoked) {
      this.publicFrameCache = { seq: rec.seq, frame };
    }
    return frame;
  }

  broadcastMessage(msg: ServerMessage) {
    const payload = JSON.stringify(msg);
    for (const ws of this.ctx.getWebSockets() as WebSocket[]) {
      try {
        ws.send(payload);
      } catch {}
    }
  }

  /** What a team said up to this row was for whoever had the seat before, and not for the player there now. */
  private heardFrom(seat: SeatId | null): number {
    return (seat !== null && this.meta?.passedOn?.[seat]) || 0;
  }

  /** The latest messages `seat` was sent. A spectator, null, never sees what was said to a team. */
  chatHistory(seat: SeatId | null): ChatMessage[] {
    return this.ctx.storage.sql
      .exec(`SELECT ${MESSAGE} FROM (SELECT * FROM chat WHERE hidden IS NULL AND ${HEARD} ORDER BY n DESC LIMIT ?) ORDER BY n ASC`, seat, this.heardFrom(seat), CHAT_HISTORY_LIMIT)
      .toArray()
      .map(chatMessage)
      .flatMap((m) => this.asSentTo(seat, m) ?? []);
  }

  /** Someone who only watches gets the words of a voice note and never its recording, so nothing at all of one with no words. */
  private asSentTo(seat: SeatId | null, message: ChatMessage): ChatMessage | null {
    if (seat !== null || !message.voice) return message;
    const { voice: _, ...words } = message;
    return words.text ? words : null;
  }

  /** Deletes the recordings whose message is gone, and lets messages whose recording is gone be only words. */
  private matchRecordings() {
    const { sql } = this.ctx.storage;
    sql.exec('DELETE FROM recordings WHERE id NOT IN (SELECT id FROM chat WHERE voice IS NOT NULL)');
    sql.exec('UPDATE chat SET voice = NULL WHERE voice IS NOT NULL AND id NOT IN (SELECT id FROM recordings)');
    sql.exec("DELETE FROM chat WHERE voice IS NULL AND text = ''"); // it was laughter, say, and nothing is left of it
  }

  /** The number of the last thing done at this table. It only goes up; `seq` goes back with an undo. */
  private get rev(): number {
    return Number(this.ctx.storage.sql.exec('SELECT MAX(n) AS n FROM actions').toArray()[0].n ?? 0);
  }

  /** Whether this seat moved or took a move back after the board numbered `rev`: in another browser, or by the clock. */
  private actedSince(rec: MatchRecord, rev: number, seat: SeatId): boolean {
    if (rec.held?.[seat]) return true;
    const answers = this.ctx.storage.sql.exec("SELECT body FROM actions WHERE n > ? AND kind = 'answers'", rev).toArray();
    if (answers.some((r) => (JSON.parse(r.body as string).move as { seat: SeatId }[]).some((a) => a.seat === seat))) return true;
    return this.ctx.storage.sql.exec("SELECT 1 FROM actions WHERE n > ? AND json_extract(body, '$.seat') = ? LIMIT 1", rev, seat).toArray().length > 0;
  }

  /** One frame for each step from `prev`, so a table can show the bots' moves one at a time. The last step is the match as it
   * is saved. A seat whose view of a step fails misses that frame, sees that the next does not follow on, and syncs. */
  async broadcastSteps(host: GameHost, prev: MatchRecord, steps: MatchRecord[]) {
    let from = prev;
    for (const step of steps.slice(0, -1)) {
      // An answer that others' then closed. A frame with nothing new in it would say that some of those asked had no choice.
      if (step.log === from.log) continue;
      try {
        await this.broadcast(host, from, step, steps.at(-1)!);
      } catch {}
      from = step;
    }
    await this.broadcast(host, from, steps.at(-1)!);
  }

  /** `saved` is the match as it stands, when it has already moved past `next`. */
  async broadcast(host: GameHost, prev: MatchRecord | null, next: MatchRecord, saved?: MatchRecord) {
    const bySeat = new Map<SeatId | null, WebSocket[]>();
    for (const ws of this.ctx.getWebSockets() as WebSocket[]) {
      const { seat } = (ws as any).deserializeAttachment() as { seat: SeatId | null };
      if (seat !== null && next.bots.includes(seat)) continue;
      const sockets = bySeat.get(seat);
      if (sockets) sockets.push(ws);
      else bySeat.set(seat, [ws]);
    }
    if (!bySeat.size) return;
    const serverNowMs = Date.now();
    const delta =
      prev !== null &&
      next.seq > prev.seq &&
      next.log.length > prev.log.length &&
      prev.log.every((entry, i) => next.log[i] === entry);
    const results = await Promise.allSettled(
      Array.from(bySeat, async ([seat, sockets]) => {
        const made = await this.makeFrame(host, next, seat, serverNowMs, delta ? { logAfterSeq: prev!.seq } : undefined);
        const frame = saved ? passedFrame(made) : made;
        // Each log entry since is one action, so a move made on this board is judged by what this board showed.
        if (saved && frame.rev !== undefined) frame.rev -= saved.log.length - next.log.length;
        const msg: ServerMessage = delta ? { t: 'frame', frame, logFromSeq: prev!.seq } : { t: 'frame', frame };
        return { sockets, payload: JSON.stringify(msg) };
      }),
    );
    let firstError: unknown;
    let hasError = false;
    for (const result of results) {
      if (result.status === 'fulfilled') {
        for (const ws of result.value.sockets) {
          try {
            ws.send(result.value.payload);
          } catch {}
        }
      } else if (!hasError) {
        firstError = result.reason;
        hasError = true;
      }
    }
    if (hasError) throw firstError;
  }

  revokedMessage(): ServerMessage {
    return { t: 'revoked', reason: this.meta!.revoked!, kind: 'withdrawn' };
  }

  rematchMessage(seat: SeatId | null): ServerMessage | null {
    if (seat === null && this.meta?.rematchPlayersOnly) return null;
    return this.meta?.rematchTableId
      ? { t: 'rematch', tableId: this.meta.rematchTableId, initiatedBy: this.meta.rematchInitiatedBy ?? 'A player', ...(this.meta.rematchSwapped ? { swapped: true } : {}) }
      : null;
  }

  /** For the room kept for `GET health` (health.ts). It saves one row and runs one call, as a move would. */
  private async health(): Promise<Response> {
    this.put(HEALTH, Date.now());
    const res = await this.env.SANDBOX.fetch('http://sandbox/run', { method: 'POST', body: JSON.stringify({ version: HEALTH, op: HEALTH, args: '{}' }) });
    const { value } = (await res.json()) as { value?: string };
    return Response.json({ rules: res.ok && value === HEALTH_VALUE });
  }

  /** Notes that a socket opened. A seat that had one before has come back: a reload, a new device or a lost connection. */
  private opened(seat: SeatId | null, table: string, request?: string) {
    log('socket-opened', { request, table, reason: seat === null ? 'spectator' : 'player' });
    if (seat === null) return;
    try {
      const before = (this.get('opened') ?? []) as SeatId[];
      if (before.includes(seat)) this.count('reconnects');
      else this.put('opened', [...before, seat]);
    } catch (e) {
      log('report-failed', { request, table, op: 'opened', ...fault(e) }); // a count never keeps a player out
    }
  }

  // Nothing may leave fetch, webSocketMessage or alarm as an exception: Cloudflare logs one with its message, and rules can
  // write every hand into theirs.
  async fetch(req: Request): Promise<Response> {
    try {
      return await this.answer(req);
    } catch (e) {
      if (e instanceof RulesError) return refused(e); // logged where the rules were called
      const [, , table, op] = new URL(req.url).pathname.split('/');
      log('internal-error', { request: req.headers.get(REQUEST_HEADER) ?? undefined, table, op, ...fault(e) });
      return Response.json({ error: 'The table could not be reached. Please try again shortly.' }, { status: 500 });
    }
  }

  private async answer(req: Request): Promise<Response> {
    const path = new URL(req.url).pathname.split('/'); // /room/<tableId>/<op>
    const op = path.at(-1);
    const request = req.headers.get(REQUEST_HEADER) ?? undefined;
    if (op === HEALTH) return this.health();
    if (this.erased) {
      this.createTables();
      this.erased = false;
    }
    if (op === 'ws') {
      const seat = req.headers.get('x-bgc-seat') || null;
      if (seat === null) {
        if (this.countSpectators() >= MAX_SPECTATORS) {
          log('socket-refused', { request, table: path[2], status: 429 });
          this.count('refusedJoins');
          return Response.json({ error: 'This table has reached its spectator limit.' }, { status: 429 });
        }
        const cached = this.getCachedPublicFrame();
        if (!cached && !this.pendingPublicFrame && this.pendingJobs >= MAX_SPECTATOR_PENDING_JOBS) {
          return Response.json({ error: 'The room is busy. Please try again shortly.' }, { status: 503 });
        }
        const pair = new WebSocketPair();
        const [client, server] = Object.values(pair);
        this.ctx.acceptWebSocket(server);
        (server as any).serializeAttachment({ seat: null });
        this.opened(null, path[2], request);
        if (!this.load() && this.lobby && !this.meta!.revoked) {
          this.sendLobby(server, null);
        } else if (cached) {
          this.send(server, { t: 'frame', frame: cached });
          const rematch = this.rematchMessage(null);
          if (rematch) this.send(server, rematch);
          const history = this.chatHistory(null);
          if (history.length > 0) this.send(server, { t: 'chat-history', messages: history });
          this.sendPresence(server);
        } else {
          void this.loadPublicFrame()
            .then(({ rec, revoked, frame }) => {
              if (!rec && !this.lobby) return this.letGo(server, 1011, 'no match');
              if (revoked) {
                this.send(server, this.revokedMessage());
                return this.letGo(server, 4410, 'revoked');
              }
              if (frame) this.send(server, { t: 'frame', frame });
              const rematch = this.rematchMessage(null);
              if (rematch) this.send(server, rematch);
              const history = this.chatHistory(null);
              if (history.length > 0) this.send(server, { t: 'chat-history', messages: history });
              this.sendPresence(server);
            })
            .catch((e) => this.send(server, { t: 'error', error: (e as Error).message }));
        }
        return new Response(null, { status: 101, webSocket: client } as ResponseInit);
      }
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);
      this.load();
      const absent = this.absent(this.openSockets());
      this.ctx.acceptWebSocket(server);
      const visitor = req.headers.get('x-bgc-visitor');
      const device = req.headers.get('x-bgc-device');
      (server as any).serializeAttachment({ seat, ...(device ? { device } : {}), ...(visitor ? { visitor } : {}), ...(request ? { request } : {}) });
      this.opened(seat, path[2], request);
      this.presenceChanged(seat, absent, server);
      this.visits(seat);
      void this.run(async () => {
        const rec = this.load();
        if (!rec && !this.lobby) return this.letGo(server, 1011, 'no match');
        if (this.meta!.revoked) {
          this.send(server, this.revokedMessage());
          return this.letGo(server, 4410, 'revoked');
        }
        if (!rec) {
          if (this.lobby!.bots.includes(seat)) {
            this.send(server, { t: 'revoked', reason: 'A bot has taken over this seat.', kind: 'bot_takeover' });
            return this.letGo(server, 4410, 'abandoned');
          }
          if (this.lobby!.quick && !this.meta!.seatNames?.[seat]) {
            this.send(server, { t: 'revoked', reason: 'Your seat was given up.', kind: 'released' });
            return this.letGo(server, 4410, 'released');
          }
          return this.sendLobby(server, seat);
        }
        if (rec.bots.includes(seat)) {
          this.send(server, { t: 'revoked', reason: 'A bot has taken over this seat.', kind: 'bot_takeover' });
          return this.letGo(server, 4410, 'abandoned');
        }
        const host = this.host(rec.version);
        this.send(server, { t: 'frame', frame: await this.makeFrame(host, rec, seat) });
        this.sendChatSettings(server);
        const rematch = this.rematchMessage(seat);
        if (rematch) this.send(server, rematch);
        const history = this.chatHistory(seat);
        if (history.length > 0) this.send(server, { t: 'chat-history', messages: history });
        this.sendPresence(server);
        // Stalled bots get another go. In a question everyone asked counts as due, so only the rules can say whether it waits for a player.
        if (this.meta!.asking || !Object.keys(this.meta!.dueSince ?? {}).length) await this.goOn(host, rec);
      }, request).catch((e) => this.send(server, { t: 'error', error: (e as Error).message }));
      return new Response(null, { status: 101, webSocket: client } as ResponseInit);
    }
    // Which seats bots hold, as last committed. Not queued: it reads one saved fact and must never wait behind a move.
    // `opened` also asks whether the match has started, and who has ever opened it.
    if (op === 'bots' || op === 'opened') {
      const rec = this.load();
      const bots = rec?.bots ?? this.lobby?.bots;
      return bots ? Response.json({ bots, ...(op === 'bots' ? { chat: this.meta?.chat, figures: this.meta?.figures } : { started: !!rec, opened: this.get('opened') ?? [] }) }) : Response.json({ error: 'No such table.' }, { status: 404 });
    }
    if (op === 'voicestart') {
      const { seat } = (await req.json()) as { seat: SeatId };
      const no = this.noVoiceFrom(seat);
      return no ? Response.json(no.body, { status: no.status }) : Response.json({ talker: this.talker(seat) });
    }
    if (op === 'voice') {
      const { status, body } = await this.noteSent((await req.json()) as SentNote, request);
      return Response.json(body, { status });
    }
    if (op === 'recording') {
      const { id, seat } = (await req.json()) as { id: string; seat: SeatId };
      if (!this.playsHere(seat)) return Response.json({ error: 'Only a player seated at this table can hear its voice notes.' }, { status: 403 });
      const found = this.ctx.storage.sql.exec('SELECT r.type, r.base64 FROM recordings r JOIN chat c ON c.id = r.id WHERE r.id = ? AND c.hidden IS NULL', id).toArray()[0];
      return found ? Response.json(found) : Response.json({ error: 'That recording is no longer here.' }, { status: 404 });
    }
    if (op === 'spectate') return this.spectate(new URL(req.url).searchParams.get('afterSeq'));
    return this.run(async () => {
      const rec = this.load();
      if (op === 'init') {
        if (rec || this.lobby) return Response.json({ error: 'This table has already started.' }, { status: 409 });
        const { chat, lastFigures, ...init } = (await req.json()) as PendingLobby & { chat?: RoomChat; lastFigures?: Meta['lastFigures'] };
        // Bots are at the table already, so theirs show from the start.
        const bots = Object.entries(lastFigures ?? {}).filter(([seat]) => init.bots.includes(seat));
        this.meta = { tableId: path[2], ...(chat ? { chat } : {}), ...(lastFigures ? { lastFigures } : {}), ...(bots.length ? { figures: Object.fromEntries(bots) } : {}), ...(init.turnSeconds ? { turnSeconds: init.turnSeconds } : {}) };
        if (init.seats.length - init.bots.length >= 2) {
          try {
            await startMatch(this.host(init.version), init); // a game that can't start says so now, not once friends have gathered
          } catch (e) {
            return refused(e);
          }
          this.lobby = init;
          this.put('lobby', init);
          this.put('meta', this.meta);
          return Response.json({ seq: 0, phase: 'waiting' });
        }
        const host = this.host(init.version);
        let settled: { rec: MatchRecord; status?: Status };
        try {
          settled = await this.bots(host, await startMatch(host, init));
        } catch (e) {
          return refused(e);
        }
        this.put('meta', this.meta);
        await this.commit(host, null, settled.rec, settled.status);
        return Response.json({ seq: settled.rec.seq });
      }
      if (!rec && !this.lobby) return Response.json({ error: 'No such table.' }, { status: 404 });
      // The sweep asks this first, and `run` has just sent any report the catalogue was still owed.
      if (op === 'settle') {
        if (this.meta!.unreported) return Response.json({ error: 'The catalogue has not heard of the last move yet.' }, { status: 503 });
        const stands = this.stands();
        if (!rec) return Response.json({ stands });
        try {
          const { outcome } = await this.host(rec.version).status(rec.state);
          return Response.json({ stands, ...(outcome ? { end: { moves: rec.log.length, winners: outcome.winners, scores: outcome.scores ?? null } } : {}) });
        } catch (e) {
          return refused(e); // it may be a finished game, so it is kept
        }
      }
      if (op === 'erase') {
        const { stands } = (await req.json()) as { stands: string };
        if (stands !== this.stands()) return Response.json({ error: 'Someone has just moved or sat down.' }, { status: 409 });
        await this.erase();
        return Response.json({ ok: true });
      }
      if (op === 'clear') {
        const { chat, names, hiddenBefore, recordingsBefore = null } = (await req.json()) as { chat: boolean; names: boolean; hiddenBefore: number; recordingsBefore?: number | null };
        const { sql } = this.ctx.storage;
        const messages = () => Number(sql.exec('SELECT COUNT(*) AS n FROM chat').toArray()[0].n);
        const kept = () => Number(sql.exec('SELECT COUNT(*) AS n FROM recordings').toArray()[0].n);
        const had = messages();
        const hadRecordings = kept();
        this.ctx.storage.transactionSync(() => {
          if (chat) {
            sql.exec('DELETE FROM chat');
            this.meta = { ...this.meta, chatClosed: true };
            this.put('meta', this.meta);
          } else sql.exec('DELETE FROM chat WHERE hidden <= ?', hiddenBefore);
          if (recordingsBefore !== null) for (const table of ['recordings', 'refused']) sql.exec(`DELETE FROM ${table} WHERE ts <= ?`, recordingsBefore);
          if (chat) sql.exec('DELETE FROM refused');
          this.matchRecordings();
          if (names) this.dropNames(Object.keys(this.meta?.seatNames ?? {}));
        });
        const recordings = hadRecordings - kept();
        if (chat || names || recordings) await this.showForgotten(rec);
        return Response.json({
          messages: had - messages(), hiddenFrom: sql.exec('SELECT MIN(hidden) AS at FROM chat').toArray()[0].at,
          recordings, recordingsFrom: sql.exec('SELECT MIN(ts) AS at FROM (SELECT ts FROM recordings UNION ALL SELECT ts FROM refused)').toArray()[0].at,
        });
      }
      if (op === 'forget') {
        const { seat } = (await req.json()) as { seat: SeatId };
        let messages = 0;
        this.ctx.storage.transactionSync(() => {
          messages = this.hideChat(seat);
          this.dropNames([seat]);
        });
        await this.showForgotten(rec);
        return Response.json({ messages });
      }
      if (op === 'unrematch') {
        const { tableId } = (await req.json()) as { tableId: string };
        if (this.meta!.rematchTableId === tableId) {
          this.meta = { ...this.meta, rematchTableId: undefined, rematchInitiatedBy: undefined, rematchSwapped: undefined, rematchPlayersOnly: undefined };
          this.put('meta', this.meta);
        }
        return Response.json({ ok: true });
      }
      if (op === 'disconnect') {
        // With `device`, only that browser's connections: the player's others play on. An empty one asks everybody at the seat to connect again.
        const { seat, passedOn, device, reason } = (await req.json()) as { seat: SeatId; passedOn?: boolean; device?: string; reason?: 'signed-out' };
        if (device === undefined) this.chatOwner.set(seat, (this.chatOwner.get(seat) ?? 0) + 1);
        const before = this.absent(this.openSockets());
        let closed = 0;
        for (const ws of this.ctx.getWebSockets() as WebSocket[]) {
          const att = (ws as any).deserializeAttachment() as Attachment | null;
          if (att?.seat !== seat || (device && att.device && att.device !== device)) continue;
          // One opened before the seat was linked says nothing of its browser. It may connect again, if its token still works.
          if (device === '' || (device && !att.device)) this.letGo(ws, 1012, 'reconnect');
          else this.letGo(ws, 4403, device ? 'signed-out' : (reason ?? 'seat-rotated'));
          closed++;
        }
        this.presenceChanged(seat, before);
        // Counted again when the link is opened: the host may open it, and must not read what the team said meanwhile.
        const opened = device === undefined && !!this.meta?.linkOut?.includes(seat);
        if (passedOn) this.dropFigures([seat]);
        if (passedOn || opened) {
          const linkOut = (this.meta!.linkOut ?? []).filter((s) => s !== seat);
          this.meta = { ...this.meta, passedOn: { ...this.meta!.passedOn, [seat]: this.lastChatRow() }, linkOut: passedOn ? [...linkOut, seat] : linkOut };
          this.put('meta', this.meta);
        }
        return Response.json({ ok: true, closed });
      }
      if (op === 'revoke') {
        const { reason } = (await req.json()) as { reason: string };
        this.meta = { ...this.meta, revoked: reason };
        delete this.meta.turnDeadlineMs;
        this.put('meta', this.meta);
        this.invalidatePublicFrame();
        await this.ctx.storage.deleteAlarm();
        for (const ws of this.ctx.getWebSockets() as WebSocket[]) {
          this.send(ws, this.revokedMessage());
          this.letGo(ws, 4410, 'revoked');
        }
        return Response.json({ ok: true });
      }
      if (op === 'start') {
        if (this.meta!.revoked) return Response.json({ error: this.meta!.revoked }, { status: 410 });
        if (rec) return Response.json({ error: 'This match has already started.' }, { status: 409 });
        const { by, held } = (await req.json()) as { by?: SeatId; held?: SeatId[] };
        const { seats, bots } = this.lobby!;
        if (by !== this.hostSeat())
          return Response.json({ error: 'Only the table host can start the match early.' }, { status: 403 });
        // A seat named here that the catalogue doesn't hold belongs to a join whose answer was lost: nobody can play it.
        const unheld = held ? seats.filter((s) => !bots.includes(s) && !held.includes(s)) : [];
        const started = await this.startFromLobby([...new Set([...bots, ...this.openSeats(), ...unheld])]);
        return started.ok ? Response.json({ ok: true, seq: started.rec.seq, bots: started.rec.bots }) : started.refusal;
      }
      if (op === 'chatsettings') {
        if (this.meta!.revoked) return Response.json({ error: this.meta!.revoked }, { status: 410 });
        const { by, filter, reactionsOnly } = (await req.json()) as { by: SeatId; filter?: boolean; reactionsOnly?: boolean };
        if (by !== this.hostSeat()) return Response.json({ error: 'Only the table host can change the chat.' }, { status: 403 });
        if (filter === false && this.chat.strangers) return Response.json({ error: 'The word filter stays on at a public table.' }, { status: 409 });
        const unfilteredTo = filter && !this.filterOn ? this.lastChatRow() : this.meta!.unfilteredTo;
        this.meta = { ...this.meta, ...(unfilteredTo !== undefined ? { unfilteredTo } : {}), chat: { ...this.chat, ...(filter !== undefined ? { filter } : {}), ...(reactionsOnly !== undefined ? { reactionsOnly } : {}) } };
        this.put('meta', this.meta);
        const message = this.chatSettingsMessage() as Extract<ServerMessage, { t: 'chat-settings' }>;
        this.broadcastMessage(message);
        return Response.json(message.settings);
      }
      if (op === 'chatcontext') {
        // For a report: the room's own copy of the message and what led to it, never the reporter's, and only what the reporter was sent.
        const { id, by } = (await req.json()) as { id: string; by: SeatId };
        const messages = this.ctx.storage.sql
          .exec(`SELECT ${MESSAGE} FROM (SELECT * FROM chat WHERE n <= (SELECT n FROM chat WHERE id = ?) AND ${HEARD} ORDER BY n DESC LIMIT ?) ORDER BY n`, id, by, this.heardFrom(by), REPORT_CONTEXT + 1)
          .toArray()
          .map(chatMessage);
        if (messages.at(-1)?.id !== id) return Response.json({ error: 'That message is no longer here to report.' }, { status: 404 });
        // The host admin reads everything that was heard, also what a player's page said was a scream.
        const told = new Map(this.ctx.storage.sql.exec('SELECT id, said FROM chat WHERE said IS NOT NULL').toArray().map((r) => [r.id, String(r.said)]));
        for (const m of messages) m.text = told.get(m.id) ?? m.text;
        const recording = this.ctx.storage.sql.exec("SELECT type || ',' || base64 AS sound FROM recordings WHERE id = ?", id).toArray()[0]?.sound ?? null;
        return Response.json({ messages, seq: rec?.seq ?? 0, recording });
      }
      if (op === 'seatname' && this.meta!.revoked) return Response.json({ error: `This game version was withdrawn: ${this.meta!.revoked}` }, { status: 410 });
      if (!rec) {
        if (op === 'seatname') {
          const { seat, nickname, figure, back, joined, alerts } = (await req.json()) as { seat?: unknown; nickname?: unknown; figure?: unknown; back?: boolean; joined?: number; alerts?: SeatId[] };
          const clean = typeof nickname === 'string' ? nickname.trim().slice(0, 40) : '';
          if (typeof seat !== 'string' || !this.lobby!.seats.includes(seat) || !clean)
            return Response.json({ error: 'Send a valid seat and nickname.' }, { status: 400 });
          if (this.lobby!.bots.includes(seat)) return Response.json({ error: BOT_HOLDS_SEAT }, { status: 409 });
          if (this.refuses(clean, 'name')) return Response.json(NAME_REFUSED, { status: 400 });
          const { quick } = this.lobby!;
          const had = this.meta!.came?.[seat];
          if (had && had.joined === joined) {
            // They pressed again: the seat is theirs, and they are back.
            this.meta = { ...this.meta, came: { ...this.meta!.came, [seat]: { joined, seen: Date.now() } } };
            this.put('meta', this.meta);
            return Response.json({ ok: true, started: false });
          }
          if (this.meta!.released?.some((r) => r.seat === seat && r.joined === joined))
            return Response.json({ error: 'This seat was given up.', code: 'SEAT_RELEASED' }, { status: 409 });
          if (quick) {
            const gone = this.goneSeats((s) => (alerts?.includes(s) ? quick.goneWithAlertsMs : quick.goneMs));
            if (gone.length) this.releaseSeats(gone, 'You were away for a while.');
          }
          const before = this.meta;
          const now = Date.now();
          const waiting = Object.keys(before?.seatNames ?? {}).filter((s) => s !== seat);
          this.meta = { ...before, seatNames: { ...(before?.seatNames ?? {}), [seat]: clean }, came: { ...before?.came, [seat]: { joined: joined ?? now, seen: now } }, figures: this.figuresWith(seat, figure, back) };
          if (!this.openSeats().length) {
            const started = await this.startFromLobby(this.lobby!.bots);
            if (started.ok) {
              this.tellWaiting('started', waiting);
              return Response.json({ ok: true, started: true, seq: started.rec.seq });
            }
            // Preserve changes to other seats made while the rules were starting.
            const { [seat]: _name, ...seatNames } = this.meta!.seatNames!;
            const { [seat]: _arrival, ...came } = this.meta!.came!;
            this.meta = { ...this.meta, seatNames, came, figures: this.figuresWith(seat, before?.figures?.[seat]) };
            this.put('meta', this.meta);
            return started.refusal;
          }
          const news = this.notYetTold(waiting);
          this.put('meta', this.meta);
          this.broadcastLobby();
          this.tellWaiting('seated', news);
          if (this.meta!.unreported) await this.report(this.meta!.unreported);
          return Response.json({ ok: true, started: false });
        }
        if (op === 'leave' || op === 'abandon') {
          if (this.meta!.revoked) return Response.json({ error: this.meta!.revoked }, { status: 410 });
          const { seat, reason } = (await req.json()) as { seat: SeatId; reason?: string };
          return this.leaveLobby(seat, reason);
        }
        if (op === 'log') return Response.json({ log: [] });
        return Response.json({ error: 'The match has not started yet.' }, { status: 409 });
      }
      const host = this.host(rec.version);
      if (op === 'ballot') {
        const { key, entries } = await req.json() as { key: string; entries: { seat: SeatId; choice: number }[] };
        const view = await host.view(rec.state, null);
        // The key covers seq and the public view, so a ballot offered before an undo never applies to the one after it.
        if (this.meta!.revoked || view.outcome || !view.tableBallot || key !== frameFromView(rec, null, view).tableBallot?.key)
          return Response.json({ error: 'The ballot has changed. Check the table and try again.' }, { status: 409 });
        const expected = view.activeSeats.filter(seat => !rec.bots.includes(seat));
        const votes = new Map(entries.map(entry => [entry.seat, entry.choice]));
        if (votes.size !== entries.length || votes.size !== expected.length || expected.some(seat => !votes.has(seat)))
          return Response.json({ error: 'Include one ballot for every delegate still due to vote.' }, { status: 400 });

        // Use the room queue and commit only after every move has passed the normal rules.
        let next = rec;
        const initialStatus: Status = {
          activeSeats: view.activeSeats,
          outcome: view.outcome,
          ...(view.asking ? { asking: view.asking, choosing: view.choosing } : {}),
          ...(view.publicReplay === false ? { publicReplay: false } : {}),
          ...(view.turnSeconds !== undefined ? { turnSeconds: view.turnSeconds } : {}),
          ...(view.phaseKey !== undefined ? { phaseKey: view.phaseKey } : {}),
        };
        let status: Status | undefined = initialStatus;
        const clearedTimeouts: SeatId[] = [];
        for (const seat of expected) {
          const choice = view.tableBallot.choices[votes.get(seat)!];
          if (!choice) return Response.json({ error: 'Choose a valid ballot option.' }, { status: 400 });
          const result = await act(host, next, seat, { kind: 'move', move: choice.move }, [], status);
          if (!result.ok) return Response.json({ error: result.error }, { status: 409 });
          clearedTimeouts.push(seat);
          next = result.rec;
          status = undefined;
        }
        const settled = await this.bots(host, next, status);
        await this.commitWithTimeouts(host, rec, settled.rec, settled.status, initialStatus, { clear: clearedTimeouts });
        await this.broadcastSteps(host, rec, settled.steps);
        return Response.json({ seq: settled.rec.seq });
      }
      if (op === 'seatname') {
        const { seat, nickname, figure, back } = (await req.json()) as { seat?: unknown; nickname?: unknown; figure?: unknown; back?: boolean };
        const clean = typeof nickname === 'string' ? nickname.trim().slice(0, 40) : '';
        if (typeof seat !== 'string' || !rec.seats.includes(seat) || !clean)
          return Response.json({ error: 'Send a valid seat and nickname.' }, { status: 400 });
        if (rec.bots.includes(seat)) return Response.json({ error: BOT_HOLDS_SEAT }, { status: 409 });
        if (this.refuses(clean, 'name')) return Response.json(NAME_REFUSED, { status: 400 });
        this.meta = { ...this.meta, seatNames: { ...(this.meta?.seatNames ?? {}), [seat]: clean }, figures: this.figuresWith(seat, figure, back) };
        this.put('meta', this.meta);
        this.invalidatePublicFrame();
        await this.broadcast(host, rec, rec);
        return Response.json({ ok: true });
      }
      if (op === 'leave') {
        if (this.meta!.revoked) return Response.json({ error: this.meta!.revoked }, { status: 410 });
        const { seat, waiting } = (await req.json()) as { seat: SeatId; waiting?: boolean };
        if (waiting) return Response.json({ error: 'This match has already started.' }, { status: 409 });
        const res = await this.abandonSeat(host, rec, seat, [{ type: 'seat-left', seat, summary: 'left the table (bot took over)' }], 'You left this table.');
        return res.ok ? Response.json({ seq: res.seq, bots: res.bots }) : Response.json({ error: res.error }, { status: res.status });
      }
      if (op === 'expel') {
        if (this.meta!.revoked) return Response.json({ error: this.meta!.revoked }, { status: 410 });
        const { by, seat } = (await req.json()) as { by: SeatId; seat: SeatId };
        if (!rec.seats.includes(by) || rec.bots.includes(by))
          return Response.json({ error: 'Only an active human player at this table can expel a timed-out opponent.' }, { status: 403 });
        if (!rec.seats.includes(seat))
          return Response.json({ error: 'No such seat at this table.' }, { status: 404 });
        if (seat === by)
          return Response.json({ error: 'Use Leave table to hand your own seat to a bot.' }, { status: 400 });
        if (rec.bots.includes(seat))
          return Response.json({ error: 'That seat is already controlled by a bot.' }, { status: 409 });
        if (!this.timedOutSeats(rec).includes(seat))
          return Response.json({ error: 'That player has not timed out yet.' }, { status: 409 });
        const events: GameEvent[] = [{ type: 'seat-expelled', seat, by, summary: 'was expelled for timing out (bot took over)' }];
        const reason = 'Your seat was handed to a bot after timing out.';
        const res = this.meta!.asking && !this.meta!.timeouts?.[seat] ? await this.endQuestion(host, rec, seat, events, reason) : await this.abandonSeat(host, rec, seat, events, reason);
        return res.ok ? Response.json({ seq: res.seq, bots: res.bots }) : Response.json({ error: res.error }, { status: res.status });
      }
      if (op === 'abandon') {
        if (this.meta!.revoked) return Response.json({ error: `This game version was withdrawn: ${this.meta!.revoked}` }, { status: 410 });
        const { seat } = (await req.json()) as { seat: SeatId };
        if (typeof seat !== 'string' || !rec.seats.includes(seat)) return Response.json({ error: 'No such seat at this table.' }, { status: 400 });
        const res = await this.abandonSeat(host, rec, seat, [], 'You left this table.');
        return res.ok ? Response.json({ seq: res.seq, seat }) : Response.json({ error: res.error }, { status: res.status });
      }
      if (op === 'log') {
        return Response.json({ log: logFor(rec.log, null).map((e, i) => ({ ...e, clientMoveId: rec.log[i].clientMoveId })) });
      }
      if (op === 'replay') {
        const status = await host.status(rec.state);
        if (status.publicReplay === false) return Response.json({ error: 'This game keeps its raw replay private.' }, { status: 403 });
        if (!status.outcome) return Response.json({ error: 'This match is still in play, so its replay is not public yet.' }, { status: 409 });
        return Response.json({ version: rec.version, seats: rec.seats, bots: rec.bots, seed: rec.seed, ...(rec.options ? { options: rec.options } : {}), log: rec.log, finalHash: stateHash(rec.state) });
      }
      if (op === 'replayframe') {
        const status = await host.status(rec.state);
        if (status.publicReplay === false) return Response.json({ error: 'This game keeps its raw replay private.' }, { status: 403 });
        if (!status.outcome) return Response.json({ error: 'This match is still in play, so its replay is not public yet.' }, { status: 409 });
        const search = new URL(req.url).searchParams;
        const moveParam = search.get('move');
        if (moveParam === null || !/^\d+$/.test(moveParam)) {
          return Response.json({ error: 'Send a non-negative integer move index.' }, { status: 400 });
        }
        const seatParam = search.get('seat');
        let seat: SeatId | null = null;
        if (seatParam) {
          if (!rec.seats.includes(seatParam)) return Response.json({ error: 'No such seat at this table.' }, { status: 400 });
          seat = seatParam;
        }
        try {
          if (!this.replayCache || this.replayCache.version !== rec.version || this.replayCache.seq !== rec.seq) {
            this.replayCache = { version: rec.version, seq: rec.seq, engine: createRoomReplay(rec, this.meta?.seatNames, { figures: this.meta?.figures }) };
          }
          return Response.json(await this.replayCache.engine.frameAt(host, Number(moveParam), seat));
        } catch (e) {
          return refused(e);
        }
      }
      if (op === 'rematch') {
        const { tableId, initiatedBy, swapped, playersOnly } = (await req.json()) as { tableId: string; initiatedBy: string; swapped?: boolean; playersOnly?: boolean };
        this.meta = { ...this.meta, rematchTableId: tableId, rematchInitiatedBy: initiatedBy, rematchSwapped: swapped || undefined, ...(playersOnly ? { rematchPlayersOnly: true } : {}) };
        this.put('meta', this.meta);
        this.invalidatePublicFrame();
        for (const ws of this.ctx.getWebSockets() as WebSocket[]) {
          const rematch = this.rematchMessage(((ws as any).deserializeAttachment() as { seat: SeatId | null }).seat);
          if (rematch) this.send(ws, rematch);
        }
        return Response.json({ ok: true });
      }
      return Response.json({ error: 'Unknown room operation.' }, { status: 404 });
    }, request);
  }

  /** Asks the catalogue whether this seat's visitor has reached a limit across every table (limits.ts), and returns the
   * sentence for the player if so. Only the hosted host names a visitor. If the catalogue can't answer, the message goes
   * out: the room's own limits per seat still hold. */
  private async overLimit(ws: WebSocket, action: 'chat' | 'reactions'): Promise<string | null> {
    const { seat, visitor } = (ws as any).deserializeAttachment() as { seat: SeatId; visitor?: string };
    if (!visitor) return null;
    try {
      const res = await this.env.TELEMETRY.fetch('http://telemetry/visit', { method: 'POST', body: JSON.stringify({ action, tableId: this.meta!.tableId, seat, address: visitor }) });
      if (res.ok) return ((await res.json()) as { message?: string }).message ?? null;
      this.log('report-failed', { op: 'visit', status: res.status });
    } catch (e) {
      this.log('report-failed', { op: 'visit', ...fault(e) });
    }
    return null;
  }

  /** A chat message from a seat, inside the room's queue. With a checker, it goes back in the queue once that has answered, so
   * a slow answer holds up chat and never a move. */
  private async chatSent(ws: WebSocket, seat: SeatId, clientMessageId: string | undefined, raw: unknown, activeSeats: SeatId[], to?: unknown): Promise<void> {
    const refuse = (error: string) => this.send(ws, { t: 'error', error, clientMessageId });
    if (!activeSeats.includes(seat)) return refuse('You are not seated at this table.');
    if (this.lobby?.quick) return refuse('Chat opens when the match starts.'); // a seat here can pass to somebody else, and what was said would seem theirs
    if (!clientMessageId || clientMessageId.length > 128) return refuse('Chat messages need a valid message id.');
    const text = typeof raw === 'string' ? raw.trim() : '';
    if (!text) return refuse('Write a message before sending.');
    if (text.length > CHAT_MAX_LENGTH) return refuse(`Chat messages must be ${CHAT_MAX_LENGTH} characters or fewer.`);
    if (to !== undefined && to !== 'team') return refuse('Send a message to the table, or to your team.');
    if (this.waiting.has(clientMessageId)) return; // sent again before it was answered: the first one will be
    if (this.chatHeldBack(ws, seat, clientMessageId)) return;
    if (this.refuses(text)) return refuse('Not sent: that has a word this table doesn’t allow.');
    const checks = !!this.checker && this.filterOn;
    const waits = checks || this.waiting.size > 0;
    if (waits || to) {
      // Waiting and refused messages are not in the chat table, so they are counted here: a check is a paid call, and asking who is on
      // a team runs the game's rules.
      const now = Date.now();
      const recent = (this.checkTimes.get(seat) ?? []).filter((t) => t > now - CHAT_RATE_WINDOW_MS);
      if (recent.length >= CHAT_RATE_LIMIT) return refuse(CHAT_TOO_FAST);
      this.checkTimes.set(seat, [...recent, now]);
    }
    const over = await this.overLimit(ws, 'chat');
    if (over) return refuse(over);
    const team = to === 'team' ? await this.teamOf(seat).catch((e) => (this.log('internal-error', { request: this.request, op: 'chat', ...fault(e) }), 'busy' as const)) : undefined;
    if (team === 'busy') return refuse('The table could not be reached. Please try again shortly.');
    if (team === null) return refuse(NO_TEAM_CHAT);
    if (!waits) return this.publishChat(seat, clientMessageId, text, team);

    const { request } = this;
    // Messages are read side by side and go out in turn. Not awaited: this job must end so that the room can go on.
    const verdict = checks ? this.checkRefuses(text, team) : Promise.resolve(false);
    const owner = this.chatOwner.get(seat);
    this.waiting.add(clientMessageId);
    this.checking = this.checking
      .then(() => verdict)
      .then((refused) =>
        this.run(async () => {
          this.waiting.delete(clientMessageId);
          // Things may have changed while it was read.
          const rec = this.load();
          const lobby = this.lobby;
          if (this.meta!.revoked || (!rec && !lobby)) return;
          if ((rec ? rec.bots : lobby!.bots).includes(seat) || this.chatOwner.get(seat) !== owner) return;
          if (this.chatHeldBack(ws, seat, clientMessageId)) return;
          if (refused && this.filterOn) return refuse('Not sent: this table doesn’t allow messages like that.');
          // The game may have moved on: the team that reads it is the one it was written to, or nobody.
          if (team && JSON.stringify(await this.teamOf(seat)) !== JSON.stringify(team)) return refuse(NO_TEAM_CHAT);
          this.publishChat(seat, clientMessageId, text, team);
        }, request),
      )
      .catch((e) => {
        this.waiting.delete(clientMessageId);
        this.log('internal-error', { request, op: 'chat', ...fault(e) });
        refuse('The table could not be reached. Please try again shortly.');
      });
  }

  /** Answers a message that can't go out whatever it says: sent already, or the chat is closed, for reactions only or too busy. */
  private chatHeldBack(ws: WebSocket, seat: SeatId, clientMessageId: string): boolean {
    const held = this.heldBack(seat, clientMessageId);
    if (held) this.send(ws, 'error' in held ? { t: 'error', error: held.error, clientMessageId } : { t: 'chat', message: held.message });
    return held !== null;
  }

  private heldBack(seat: SeatId, id: string): { message: ChatMessage } | { error: string; again?: true } | null {
    const sql = this.ctx.storage.sql;
    const existing = sql.exec(`SELECT n, hidden, ${MESSAGE} FROM chat WHERE id = ?`, id).toArray()[0] as any;
    if (existing) {
      if (existing.seat !== seat || (existing.team !== null && existing.n <= this.heardFrom(seat))) return { error: 'Chat messages need a valid message id.' }; // somebody else's, perhaps for their team alone
      return existing.hidden !== null ? { error: 'That message was removed.' } : { message: chatMessage(existing) };
    }
    if (this.meta!.chatClosed) return { error: 'Chat at this table has closed.' };
    if (this.chat.reactionsOnly) return { error: 'The host has set this table to reactions only.' };
    const recent = sql.exec('SELECT COUNT(*) AS count FROM chat WHERE seat = ? AND ts >= ?', seat, Date.now() - CHAT_RATE_WINDOW_MS).toArray()[0] as any;
    return Number(recent?.count ?? 0) >= CHAT_RATE_LIMIT ? { error: CHAT_TOO_FAST, again: true } : null;
  }

  /** A voice note from a seat. Writing it out takes seconds, so that is done outside the queue and only the start and the end wait for
   * their turn. What isn't sent out is never saved. */
  private async noteSent(sent: SentNote, request?: string): Promise<NoteAnswer> {
    const { seat, note } = sent;
    const known = this.notes.get(note.id);
    if (known) return known.seat === seat ? known.answer : noteRefused('That voice note could not be read. Record it again.');
    if ([...this.notes.values()].filter((n) => n.seat === seat).length >= NOTES_IN_HAND) return noteRefused('Your last voice notes are still being sent. Try again in a moment.', 429);
    const answer = this.hearNote(sent, request).finally(() => this.notes.delete(note.id));
    this.notes.set(note.id, { seat, answer });
    return answer;
  }

  /** Whether a person plays this seat now. */
  private playsHere(seat: SeatId): boolean {
    const here = this.load() ?? this.lobby;
    return !!here && here.seats.includes(seat) && !here.bots.includes(seat);
  }

  /** Who has this seat, for a job that ends later. It changes when the seat changes hands or its player is forgotten. */
  private talker(seat: SeatId): string {
    return `${this.woken}/${this.chatOwner.get(seat) ?? 0}`;
  }

  /** Why no voice note can come from this seat as things are now, or null. */
  private noVoiceFrom(seat: SeatId): NoteAnswer | null {
    const rec = this.load();
    const lobby = this.lobby;
    if (!rec && !lobby) return noteRefused('No such table.', 404);
    if (this.meta!.revoked) return noteRefused(this.meta!.revoked, 410);
    if (!this.transcriber) return noteRefused('This table has no voice notes.', 404);
    if (!this.playsHere(seat)) return noteRefused('You are not seated at this table.', 403);
    return lobby?.quick ? noteRefused('Chat opens when the match starts.') : null;
  }

  private async hearNote({ seat, talker, note, type, base64 }: SentNote, request?: string): Promise<NoteAnswer> {
    const { sql } = this.ctx.storage;
    const recording = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', recording))].map((b) => b.toString(16).padStart(2, '0')).join('');
    /** Why it can't be sent as things are now, or null. A note that arrived already is a yes. */
    const stopped = (): NoteAnswer | null => {
      const no = this.noVoiceFrom(seat);
      if (no) return no;
      if (this.talker(seat) !== talker) return noteRefused('Your voice note wasn’t sent.', talker.startsWith(this.woken) ? 409 : 503);
      const held = this.heldBack(seat, note.id);
      return !held ? null : 'message' in held ? SENT : noteRefused(held.error, held.again ? 429 : 409);
    };
    /** A refused recording gets the same answer from then on, because it might be misheard the next time. Only its hash is kept. */
    const refuse = (answer: NoteAnswer) =>
      this.run(async () => {
        if (this.talker(seat) !== talker) return answer; // forgotten meanwhile, so nothing of theirs is kept
        sql.exec('INSERT OR REPLACE INTO refused (hash, id, seat, ts, answer) VALUES (?, ?, ?, ?, ?)', hash, note.id, seat, Date.now(), JSON.stringify(answer));
        sql.exec('DELETE FROM refused WHERE seat = ? AND rowid NOT IN (SELECT rowid FROM refused WHERE seat = ? ORDER BY ts DESC, rowid DESC LIMIT ?)', seat, seat, REFUSED_LIMIT);
        return answer;
      }, request);

    let filter = true;
    const early = await this.run(async () => {
      const no = stopped();
      if (no) return no;
      filter = this.filterOn;
      const before = filter && sql.exec('SELECT answer FROM refused WHERE hash = ? LIMIT 1', hash).toArray()[0];
      if (before) return { before: JSON.parse(String(before.answer)) as NoteAnswer };
      const now = Date.now();
      const recent = (this.writeOuts.get(seat) ?? []).filter((t) => t > now - 60_000);
      if (recent.length >= WRITE_OUTS_A_MINUTE) return noteRefused('You are sending voice notes too quickly. Wait a minute and try again.', 429);
      this.writeOuts.set(seat, [...recent, now]);
      return null;
    }, request);
    if (early) return 'before' in early ? refuse(early.before) : early; // kept under this id too, which counts what was cut
    const asked = (sql.exec('SELECT answer FROM refused WHERE id = ? AND seat = ?', note.id, seat).toArray() as { answer: string }[])
      .reduce((n, r) => n + ((JSON.parse(r.answer) as NoteAnswer).body.cut?.length ?? 0), 0);
    let judged: ReturnType<typeof judge>;
    try {
      judged = judge(await this.transcriber!(recording, type), note, filter, asked);
    } catch (e) {
      this.count('unwrittenNotes');
      this.log('voice-not-written', { request, ...(e instanceof VoiceError ? { reason: e.reason, status: e.status } : fault(e)) });
      return noteRefused('Your voice note couldn’t be written out, so it wasn’t sent.', 503);
    }
    if (judged.is === 'too-long') return noteRefused('That voice note is too long. Keep it under 30 seconds.');
    if (judged.is === 'cut') return refuse({ status: 200, body: { cut: judged.cut } });
    if (judged.is === 'refused') return refuse(noteRefused(NOTE_REFUSED, 422));
    const { said, text, voice } = judged;
    // Nothing here can say what a sound without words is, so strangers don't get one.
    if (!said && this.chat.strangers) return noteRefused('Not sent: no words could be heard in it.', 422);
    if (filter && this.checker && said && (await this.checkRefuses(said, undefined, request))) return refuse(noteRefused(NOTE_REFUSED, 422));
    return this.run(async () => {
      // Things may have changed while it was read.
      const late = stopped();
      if (late) return late;
      if (this.filterOn && !filter) return noteRefused('The word filter was just turned on. Send it again.', 503);
      this.ctx.storage.transactionSync(() => {
        sql.exec('INSERT INTO recordings (id, ts, type, base64) VALUES (?, ?, ?, ?)', note.id, Date.now(), type, base64);
        this.publishChat(seat, note.id, text, undefined, voice, said);
      });
      return SENT;
    }, request);
  }

  /** What the checker says of a message the word filter let through. If it can't answer, the message goes out: the word filter still held. */
  private async checkRefuses(text: string, team?: TeamTalk, request = this.request): Promise<boolean> {
    try {
      return (await this.checker!({ text, before: this.saidBefore(team) })).refused;
    } catch (e) {
      this.log('chat-not-checked', { request, ...(e instanceof ChatCheckError ? { reason: e.reason, status: e.status } : fault(e)) });
      return false;
    }
  }

  /** The team this seat may write to alone now, with every seat that hears it, or null. */
  private async teamOf(seat: SeatId): Promise<TeamTalk | null> {
    const rec = this.load();
    return rec ? teamTalk(await this.host(rec.version).status(rec.state), rec.seats, seat) : null;
  }

  /** The last few messages, for the checker: with a message for everyone, none that was for a team. It never gets one from while the filter was off, or from a seat's owner before this one. */
  private saidBefore(team?: TeamTalk): string[] {
    return this.ctx.storage.sql
      .exec('SELECT n, seat, COALESCE(said, text) AS text FROM chat WHERE hidden IS NULL AND (heard IS NULL OR heard = ?) AND n > ? ORDER BY n DESC LIMIT ?', team ? JSON.stringify(team.seats) : null, this.meta!.unfilteredTo ?? 0, CHAT_CHECK_BEFORE)
      .toArray()
      .filter((m) => Number(m.n) > (this.meta!.passedOn?.[String(m.seat)] ?? 0))
      .map((m) => String(m.text))
      .reverse();
  }

  private publishChat(seat: SeatId, id: string, text: string, to?: TeamTalk, voice?: ChatVoice, said = text) {
    const sql = this.ctx.storage.sql;
    const message: ChatMessage = { id, seat, text, ts: Date.now(), ...(to ? { team: to.team } : {}), ...(voice ? { voice } : {}) };
    const heard = to ? JSON.stringify(to.seats) : null;
    sql.exec('INSERT INTO chat (id, seat, text, ts, team, heard, voice, said) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', id, seat, text, message.ts, to?.team ?? null, heard, voice ? JSON.stringify(voice) : null, said === text ? null : said);
    // Counted for each audience, so that a busy team never pushes out what everyone was told.
    sql.exec('DELETE FROM chat WHERE hidden IS NULL AND heard IS ? AND n NOT IN (SELECT n FROM chat WHERE hidden IS NULL AND heard IS ? ORDER BY n DESC LIMIT ?)', heard, heard, CHAT_HISTORY_LIMIT);
    sql.exec('DELETE FROM chat WHERE hidden IS NOT NULL AND n NOT IN (SELECT n FROM chat WHERE hidden IS NOT NULL ORDER BY n DESC LIMIT ?)', HIDDEN_LIMIT);
    if (voice) sql.exec(`DELETE FROM recordings WHERE id IN (${OVER_SHARE})`, MOST_KEPT / (this.load() ?? this.lobby)!.seats.length, Date.now() - SAFE_MS);
    this.matchRecordings();
    if (voice) {
      for (const ws of this.openSockets()) {
        const theirs = this.asSentTo(((ws as any).deserializeAttachment() as Attachment).seat, message);
        if (theirs) this.send(ws, { t: 'chat', message: theirs });
      }
      return;
    }
    if (!to) return this.broadcastMessage({ t: 'chat', message });
    for (const ws of this.openSockets()) if (to.seats.includes(((ws as any).deserializeAttachment() as Attachment).seat!)) this.send(ws, { t: 'chat', message });
  }

  async webSocketMessage(ws: WebSocket, data: string | ArrayBuffer) {
    try {
      await this.message(ws, data);
    } catch (e) {
      this.log('internal-error', { op: 'message', ...fault(e) });
      this.send(ws, { t: 'error', error: 'The table could not be reached. Please try again shortly.' });
    }
  }

  private async message(ws: WebSocket, data: string | ArrayBuffer) {
    if (this.isLetGo(ws)) return;
    this.payPresence();
    if (frameByteLength(data) > MAX_WS_FRAME_BYTES) {
      return this.send(ws, { t: 'error', error: 'Message exceeds the maximum size limit.' });
    }
    const { seat, request } = (ws as any).deserializeAttachment() as { seat: SeatId | null; request?: string };
    const now = Date.now();
    const cutoff = now - WS_RATE_WINDOW_MS;
    if (seat === null) {
      const recent = (this.spectatorMessageTimes.get(ws) ?? []).filter((t) => t > cutoff);
      if (recent.length >= SPECTATOR_WS_RATE_MAX_MESSAGES) {
        this.spectatorMessageTimes.set(ws, recent);
        return this.send(ws, { t: 'error', error: 'Too many messages. Please slow down and try again.' });
      }
      recent.push(now);
      this.spectatorMessageTimes.set(ws, recent);
      let msg: ClientMessage;
      try {
        msg = JSON.parse(typeof data === 'string' ? data : textDecoder.decode(data));
      } catch {
        return this.send(ws, { t: 'error', error: 'That message was not valid JSON.' });
      }
      const clientMoveId = msg && msg.t === 'move' && typeof msg.clientMoveId === 'string' ? msg.clientMoveId : undefined;
      if (msg?.t !== 'sync') {
        return this.send(ws, { t: 'error', error: 'Spectators cannot make moves or undo.', clientMoveId });
      }
      if (this.meta?.revoked) return this.send(ws, this.revokedMessage());
      const cached = this.getCachedPublicFrame();
      if (cached) {
        this.send(ws, { t: 'frame', frame: cached });
        this.send(ws, { t: 'chat-history', messages: this.chatHistory(null) });
        const rematch = this.rematchMessage(null);
        if (rematch) this.send(ws, rematch);
        return;
      }
      if (!this.pendingPublicFrame && this.pendingJobs >= MAX_SPECTATOR_PENDING_JOBS) {
        return this.send(ws, { t: 'error', error: 'The room is busy. Please try again shortly.' });
      }
      if (!this.load() && this.lobby && !this.meta!.revoked) return this.sendLobby(ws, null);
      await this.loadPublicFrame()
        .then(({ rec, revoked, frame }) => {
          if (!rec) return;
          if (revoked) return this.send(ws, this.revokedMessage());
          if (frame) this.send(ws, { t: 'frame', frame });
          this.send(ws, { t: 'chat-history', messages: this.chatHistory(null) });
          const rematch = this.rematchMessage(null);
          if (rematch) this.send(ws, rematch);
        })
        .catch((e) => this.send(ws, { t: 'error', error: (e as Error).message }));
      return;
    }
    if (frameByteLength(data) <= MAX_HAND_BYTES) {
      let hand: unknown;
      try {
        hand = JSON.parse(typeof data === 'string' ? data : textDecoder.decode(data));
      } catch {} // answered below
      if (isHand(hand)) return this.handSent(ws, seat, hand); // before the count of messages: pointing must not use up a player's moves
    }
    const recent = (this.seatMessageTimes.get(seat) ?? []).filter((t) => t > cutoff);
    if (recent.length >= WS_RATE_MAX_MESSAGES) {
      this.seatMessageTimes.set(seat, recent);
      return this.send(ws, { t: 'error', error: 'Too many messages. Please slow down and try again.' });
    }
    recent.push(now);
    this.seatMessageTimes.set(seat, recent);
    let msg: ClientMessage;
    try {
      msg = JSON.parse(typeof data === 'string' ? data : textDecoder.decode(data));
    } catch {
      return this.send(ws, { t: 'error', error: 'That message was not valid JSON.' });
    }
    if (msg?.t === 'presence') return this.pageShown(ws, seat, msg.status);
    if (isHand(msg)) return this.send(ws, { t: 'error', error: BAD_HAND }); // too long to be one
    if (this.pendingJobs >= MAX_PENDING_JOBS) {
      this.moveFailed('busy', request);
      return this.send(ws, { t: 'error', error: 'The room is busy. Please try again shortly.' });
    }
    const clientMoveId = msg && msg.t === 'move' && typeof msg.clientMoveId === 'string' ? msg.clientMoveId : undefined;
    const clientMessageId = msg && msg.t === 'chat' && typeof msg.clientMessageId === 'string' ? msg.clientMessageId.trim() : undefined;
    await this.run(async () => {
      if (this.isLetGo(ws)) return; // while this waited its turn
      const rec = this.load();
      const lobby = this.lobby;
      if (!rec && !lobby) return;
      if (this.meta!.revoked) return this.send(ws, this.revokedMessage());
      const bots = rec ? rec.bots : lobby!.bots;
      const activeSeats = rec ? rec.seats : lobby!.seats;
      if (seat !== null && bots.includes(seat)) {
        this.send(ws, { t: 'revoked', reason: 'A bot has taken over this seat.', kind: 'bot_takeover' });
        return this.letGo(ws, 4410, 'abandoned');
      }
      if (msg?.t === 'sync') {
        if (!rec) return this.sendLobby(ws, seat);
        this.send(ws, { t: 'frame', frame: await this.makeFrame(this.host(rec.version), rec, seat) });
        this.sendChatSettings(ws);
        this.send(ws, { t: 'chat-history', messages: this.chatHistory(seat) });
        const rematch = this.rematchMessage(seat);
        if (rematch) this.send(ws, rematch);
        this.sendPresence(ws);
        return;
      }
      if (msg?.t === 'figure') return this.figureChosen(ws, seat, msg.figure, rec);
      if (msg?.t === 'chat') return this.chatSent(ws, seat, clientMessageId, msg.text, activeSeats, msg.to);
      if (msg?.t === 'reaction') {
        if (!activeSeats.includes(seat)) return this.send(ws, { t: 'error', error: 'You are not seated at this table.' });
        if (typeof msg.reaction !== 'string' || !REACTION_SET.has(msg.reaction)) {
          return this.send(ws, { t: 'error', error: 'Choose one of the quick reactions.' });
        }
        const now = Date.now();
        const last = this.reactionTimes.get(seat);
        if (last !== undefined && now - last < REACTION_RATE_WINDOW_MS) {
          return this.send(ws, { t: 'error', error: 'Wait a moment before sending another reaction.' });
        }
        const over = await this.overLimit(ws, 'reactions');
        if (over) return this.send(ws, { t: 'error', error: over });
        this.reactionTimes.set(seat, now);
        this.broadcastMessage({
          t: 'reaction',
          event: { id: crypto.randomUUID(), seat, reaction: msg.reaction as ReactionId, ts: now },
        });
        return;
      }
      if (!rec) {
        if (msg?.t === 'abandon') return void (await this.leaveLobby(seat));
        return this.send(ws, { t: 'error', error: 'The match has not started yet.', clientMoveId });
      }
      const host = this.host(rec.version);
      if (msg?.t === 'abandon') {
        const res = await this.abandonSeat(host, rec, seat, [], 'You left this table.');
        if (!res.ok) return this.send(ws, { t: 'error', error: res.error });
        return;
      }
      // Two browsers may hold this seat. The first to act counts, and the other gets the board as it is now, not an error.
      if ((msg?.t === 'move' || msg?.t === 'undo') && typeof msg.rev === 'number' && !(clientMoveId && hasMove(rec, clientMoveId)) && this.actedSince(rec, msg.rev, seat))
        return this.send(ws, { t: 'frame', frame: await this.makeFrame(host, rec, seat), ...(clientMoveId ? { dropped: clientMoveId } : {}) });
      let action: Action;
      if (msg?.t === 'undo') action = { kind: 'undo' };
      else if (msg?.t === 'move' && 'move' in msg) action = { kind: 'move', move: msg.move as Json, clientMoveId };
      else return this.send(ws, { t: 'error', error: 'Send a move, an undo, an abandon, a sync, a chat or a reaction message.' });
      let res;
      try {
        res = await act(host, rec, seat, action);
      } catch (e) {
        this.moveFailed(e instanceof RulesError && e.status !== 503 ? 'rules' : 'host', request, { seq: rec.seq, ...(e instanceof RulesError ? {} : fault(e)) });
        return this.send(ws, { t: 'error', error: (e as Error).message, clientMoveId });
      }
      if (!res.ok) {
        this.log('move-refused', { op: action.kind, seq: rec.seq });
        this.count('refusedMoves');
        return this.send(ws, { t: 'error', error: res.error, clientMoveId });
      }
      if (res.duplicate) return this.send(ws, { t: 'frame', frame: await this.makeFrame(host, rec, seat) });
      const timeoutUpdates = action.kind === 'move' && !this.meta!.asking ? { clear: [seat] } : undefined;
      const settled = await this.bots(host, res.rec);
      if (settled.rec.log === rec.log) {
        // An answer, and others are still to come. Its own player is told that it arrived, and nobody anything else.
        this.keep(settled.rec);
        const frame = await this.makeFrame(host, settled.rec, seat);
        for (const own of this.openSockets()) if (((own as any).deserializeAttachment() as Attachment).seat === seat) this.send(own, { t: 'frame', frame });
        return;
      }
      await this.commitWithTimeouts(host, rec, settled.rec, settled.status, undefined, timeoutUpdates);
      await this.broadcastSteps(host, rec, settled.steps);
      const ms = Date.now() - now;
      const slow = ms > SLOW_MOVE_MS;
      this.log(slow ? 'slow-move' : 'move', { op: action.kind, seq: settled.rec.seq, botMoves: settled.rec.log.length - res.rec.log.length, ms });
      if (slow) this.count('slowMoves');
    }, request).catch((e) => {
      if (msg?.t === 'move' || msg?.t === 'undo') this.moveFailed('host', request, fault(e));
      this.send(ws, { t: 'error', error: (e as Error).message, clientMoveId });
    });
  }

  private moveFailed(why: 'busy' | 'rules' | 'host', request?: string, fields: LogFields = {}) {
    this.log('move-failed', { request, reason: why, ...fields });
    this.count('failedMoves');
  }

  async webSocketClose(ws: WebSocket, code: number, reason: string) {
    this.sendCounts(); // the room may sleep now
    this.spectatorMessageTimes.delete(ws);
    this.gone(ws);
    try {
      ws.close(code, reason);
    } catch {}
  }

  /** A connection that broke. Without this, the player would look as if they were still here. */
  async webSocketError(ws: WebSocket) {
    this.spectatorMessageTimes.delete(ws);
    this.gone(ws);
  }

  private gone(ws: WebSocket) {
    if (this.erased) return;
    try {
      this.load();
      const { seat } = (ws as any).deserializeAttachment() as Attachment;
      if (seat === null || this.isLetGo(ws)) return; // told when it was let go
      const came = this.meta!.came?.[seat];
      if (came) {
        this.meta = { ...this.meta, came: { ...this.meta!.came, [seat]: { joined: came.joined, seen: Date.now() } } };
        this.put('meta', this.meta);
      }
      this.presenceChanged(seat, this.absent([...this.openSockets().filter((other) => other !== ws), ws]));
    } catch (e) {
      this.log('internal-error', { op: 'close', ...fault(e) });
    }
  }

  /** The turn clock ran out: the game's bot moves for every human seat that was due, logged as a timeout. */
  async alarm() {
    try {
      await this.playDueTurns();
    } catch (e) {
      this.log('turn-clock-failed', { op: 'alarm', ...fault(e) });
      throw new Error('The turn clock failed.'); // so that the alarm is tried again
    }
  }

  /** A clock ran out before everyone due had made a first move. Whoever isn't here loses the seat to a bot. If the clock was the short one
   * and they are all here by now, they get the ordinary one. */
  private async firstMovesDue(host: GameHost, rec: MatchRecord, status: Status) {
    const absent = this.notArrived(status, rec.bots);
    for (const seat of absent) {
      const now = this.load()!;
      if (now.bots.includes(seat)) continue;
      const res = await this.abandonSeat(host, now, seat, [{ type: 'seat-left', seat, summary: 'did not arrive (bot took over)' }], 'You did not arrive in time, so a bot has your seat.');
      if (!res.ok) throw new RulesError(res.status, res.error);
    }
    if (absent.length) return; // each of those set the clock again
    this.meta = { ...this.meta, firstMoves: { ...this.meta!.firstMoves!, running: false } };
    const seconds = this.turnClock(status);
    this.meta = { ...this.meta, timerSeconds: seconds, turnDeadlineMs: undefined, alarmStage: undefined };
    this.put('meta', this.meta);
    this.invalidatePublicFrame();
    await this.rescheduleAlarm(seconds);
    await this.armHold(true);
    await this.broadcast(host, rec, rec);
  }

  /** The game's bot moves for every player still due, logged as a time-out. */
  private async moveForPlayers(host: GameHost, rec: MatchRecord, initial: Status): Promise<{ rec: MatchRecord; status?: Status; recorded: SeatId[] }> {
    let next = rec;
    let status: Status | undefined = initial;
    const recorded: SeatId[] = [];
    for (const seat of playersDue(rec, initial)) {
      const current: Status = status ?? await host.status(next.state);
      status = current;
      if (!current.activeSeats.includes(seat)) continue;
      const timeout: GameEvent = { type: 'turn-timeout', seat, summary: 'timed out (auto-played)' };
      try {
        const res = await act(host, next, seat, { kind: 'move', move: await botMove(host, next, seat) }, [timeout], current);
        if (res.ok) {
          // Marking the seat would show everyone that it had something to answer. Its own turn soon comes.
          if (!current.asking) recorded.push(seat);
          next = res.rec;
          status = undefined;
        }
      } catch (e) {
        this.log('turn-clock-failed', { op: 'bot', seq: next.seq, ...fault(e) });
      }
    }
    return { rec: next, status, recorded };
  }

  /** A question at a table with no clock has waited a week, and another player asks for `seat`. Who holds it up is a secret, so everyone who hasn't
   * answered gets their bot's answer, and `seat` is lost only if its player never came by in all that time. */
  private async endQuestion(host: GameHost, rec: MatchRecord, seat: SeatId, events: GameEvent[], reason: string) {
    const lost = !this.meta!.visited?.includes(seat);
    let next = rec;
    let settled;
    try {
      if (lost) {
        const res = await act(host, rec, seat, { kind: 'abandon' }, events);
        if (!res.ok) return { ok: false as const, status: 409, error: res.error };
        next = res.rec;
      }
      const { hold: _, ...open } = next;
      const moved = await this.moveForPlayers(host, open, await host.status(open.state));
      settled = await this.bots(host, moved.rec, moved.status);
    } catch (e) {
      if (e instanceof RulesError) return { ok: false as const, status: e.status === 503 ? 503 : 422, error: e.message };
      throw e;
    }
    if (settled.rec.log === rec.log) return { ok: false as const, status: 503, error: 'The game could not go on. Please try again shortly.' };
    if (lost) this.dropFigures([seat]);
    await this.commitWithTimeouts(host, rec, settled.rec, settled.status);
    if (lost) this.closeSeat(seat, reason);
    try {
      await this.broadcastSteps(host, rec, settled.steps);
    } finally {
      if (lost) this.botsSat([seat]);
    }
    return { ok: true as const, seq: settled.rec.seq, bots: settled.rec.bots };
  }

  /** The end of a hold: a question that waits for nobody closes, and any other goes on with the clock it had. */
  private async holdOver(host: GameHost, rec: MatchRecord, then: number | null) {
    this.meta = { ...this.meta, hold: undefined };
    this.put('meta', this.meta);
    const { hold: _, ...open } = rec;
    this.keep(open);
    if (then !== null) await this.ctx.storage.setAlarm(then);
    await this.goOn(host, open);
  }

  private async playDueTurns() {
    await this.run(async () => {
      let rec = this.load();
      if (!rec || this.meta!.revoked) return;
      // This job may have queued behind a commit that reset the clock; then the turn it fired for is over.
      const due = await this.ctx.storage.getAlarm();
      if (due !== null && due > Date.now()) return;
      let effectiveTurnSeconds: number | null = null;
      try {
        const host = this.host(rec.version);
        const { hold } = this.meta!;
        if (hold && (hold.then === null || hold.then > Date.now())) return await this.holdOver(host, rec, hold.then);
        const initialStatus = await host.status(rec.state);
        effectiveTurnSeconds = this.meta!.firstMoves?.running ? (this.meta!.timerSeconds ?? null) : this.turnClock(initialStatus);
        if (initialStatus.outcome || !effectiveTurnSeconds) return;
        const nowMs = Date.now();
        const deadline = this.meta!.turnDeadlineMs;
        if (this.meta!.alarmStage === 'warning' && typeof deadline === 'number' && deadline > nowMs) {
          const activeHumans = playersDue(rec, initialStatus);
          const alreadySent = this.meta!.warningSentDeadlineMs === deadline;
          this.meta = { ...this.meta, alarmStage: 'timeout', warningSentDeadlineMs: deadline };
          this.put('meta', this.meta);
          await this.ctx.storage.setAlarm(deadline);
          await this.armHold(true);
          if (!alreadySent && activeHumans.length) {
            const looking = this.seatsLooking();
            const notLooking = activeHumans.filter((s) => !looking.has(s));
            if (notLooking.length) {
              this.notifyPush('low-time', notLooking, Math.max(0, deadline - nowMs));
            }
          }
          return;
        }
        if (this.meta!.firstMoves?.running || this.notArrived(initialStatus, rec.bots).length) return await this.firstMovesDue(host, rec, initialStatus);
        if (hold) this.meta = { ...this.meta, hold: undefined };
        if (rec.hold) this.keep(rec = { ...rec, hold: undefined }); // the clock has run out for everyone, so there is no more to hide
        const moved = await this.moveForPlayers(host, rec, initialStatus);
        const settled = await this.bots(host, moved.rec, moved.status);
        if (settled.rec.log === rec.log) {
          if (settled.rec !== rec) this.keep(rec = settled.rec);
          await this.rescheduleAlarm(effectiveTurnSeconds);
          await this.broadcast(host, rec, rec); // their clocks stood at zero
          return;
        }
        await this.commitWithTimeouts(host, rec, settled.rec, settled.status, initialStatus, { record: moved.recorded });
        await this.broadcastSteps(host, rec, settled.steps);
      } catch (e) {
        this.log('turn-clock-failed', { seq: rec.seq, ...fault(e) });
        if (!this.meta?.revoked) {
          const seconds = this.meta?.timerSeconds !== undefined ? this.meta.timerSeconds : (effectiveTurnSeconds ?? this.meta?.turnSeconds ?? null);
          const currentAlarm = await this.ctx.storage.getAlarm();
          if (currentAlarm === null || currentAlarm <= Date.now()) {
            await this.rescheduleAlarm(seconds);
            await this.broadcast(this.host(rec.version), rec, this.load() ?? rec).catch(() => {}); // the rules may still be failing
          }
        }
      }
    });
  }
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    if (req.headers.get('x-bgc-key') !== env.INTERNAL_KEY) return new Response('forbidden', { status: 403 });
    const m = new URL(req.url).pathname.match(/^\/room\/([A-Za-z0-9_-]+)\/[a-z]+$/);
    if (!m) return new Response('not found', { status: 404 });
    return env.ROOMS.get(env.ROOMS.idFromName(m[1])).fetch(req);
  },
};
