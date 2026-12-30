import type { PlayerSettings } from './preferences.ts';
// The shell's only persistent state, in localStorage: this browser's seat tokens, one per table, and its settings.
import { isFigureId, type BotDifficulty, type ChangedOption, type FigureId, type OptionValues } from '@boardgamecommons/core';
import { LocalSocket, isLocal, localApi, startLocalTable, type TableSocket } from './local/room.ts';
import type { MatchOutcomeResult } from './match-summary.ts';

export type SeatEntry = {
  token: string;
  nickname: string;
  game?: string;
  status?: string;
  result?: MatchOutcomeResult;
  score?: number | null;
  endedAt?: number;
  /** Taken as a guest or recovered by someone signed in: it stays out of their account, and so does its rematch. */
  guest?: true;
  /** The game's link, at a table of strangers: the host keeps it off such a table, and practising meanwhile needs it. */
  link?: string;
};
type Seats = Record<string, SeatEntry>;
export type LocalSeat = { token: string; nickname: string; id?: string };

let storageFailed = false;
const memorySeats: Seats = {};

export function isStorageFailed() {
  return storageFailed;
}

export function markStorageFailed() {
  if (!storageFailed) {
    storageFailed = true;
    try {
      dispatchEvent(new Event('bgc:storage'));
    } catch {}
  }
}

export function seats(): Seats {
  let stored: Seats = {};
  try {
    stored = JSON.parse(localStorage.getItem('bgc:seats') ?? '{}');
  } catch {
    stored = {};
  }
  return { ...stored, ...memorySeats };
}

export type SeatKind = {
  /** Offers the nickname again at the next table. */
  remember?: boolean;
  /** A signed-in player sat down as a guest, or recovered the seat. */
  guest?: boolean;
  /** The seat came from the player's account, so it is there already. */
  linked?: boolean;
};

export function saveSeat(tableId: string, token: string, nickname: string, game?: string | null, { remember = true, guest = false, linked = false }: SeatKind = {}) {
  const prev = seats();
  const entry: SeatEntry = {
    token,
    nickname,
    ...(game ? { game } : prev[tableId]?.game ? { game: prev[tableId].game } : {}),
    ...(guest ? { guest: true } : {}),
    ...(prev[tableId]?.link ? { link: prev[tableId].link } : {}),
  };
  memorySeats[tableId] = entry;
  const all = { ...prev, [tableId]: entry };
  try {
    localStorage.setItem('bgc:seats', JSON.stringify(all));
    if (remember) rememberNickname(nickname);
  } catch {
    markStorageFailed();
  }
  try {
    dispatchEvent(new CustomEvent('bgc:seat-saved', { detail: { tableId, token, guest, linked } }));
  } catch {}
  return entry;
}

export function loadHotSeats(tableId: string): { seats: LocalSeat[]; persisted: boolean } {
  const key = `bgc:shared:${tableId}`;
  try {
    const raw = localStorage.getItem(key);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) return { seats: parsed, persisted: true };
    }
  } catch {}
  try {
    const raw = sessionStorage.getItem(key);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return { seats: parsed, persisted: false };
    }
  } catch {}
  return { seats: [], persisted: false };
}

export function saveHotSeats(tableId: string, list: LocalSeat[], persist: boolean): boolean {
  const key = `bgc:shared:${tableId}`;
  const json = JSON.stringify(list);
  if (persist) {
    try {
      localStorage.setItem(key, json);
      try { sessionStorage.removeItem(key); } catch {}
      return true;
    } catch {
      markStorageFailed();
    }
  }
  try {
    sessionStorage.setItem(key, json);
    try { localStorage.removeItem(key); } catch {}
  } catch {
    markStorageFailed();
  }
  return false;
}

/** Seats a shared device's players in the rematch, each in the seat kept for them. Whoever can't be is asked to join there. */
export async function moveHotSeats(tableId: string, nextTableId: string): Promise<void> {
  const { seats: last, persisted } = loadHotSeats(tableId);
  if (!last.length || loadHotSeats(nextTableId).seats.length) return;
  const next: LocalSeat[] = [];
  for (const { token, nickname } of last) {
    const j = await api('POST', `/tables/${nextTableId}/join`, { nickname, testerId: testerId(), from: token });
    if (!j.error) next.push({ token: j.token, nickname, id: j.seat });
  }
  if (next.length) saveHotSeats(nextTableId, next, persisted);
}

/** This browser's seat token at the table `tableId` is the rematch of, if it has one: the seat there is kept for its player.
 * `rematchOf` is the start of that table's id, as the host tells anyone; asked for when the page doesn't know it. A shared
 * device has a seat for each player, so there `nickname` says who is back. */
export async function lastSeatToken(tableId: string, rematchOf?: string | null, nickname?: string): Promise<string | undefined> {
  const last = rematchOf === undefined ? ((await api('GET', `/tables/${tableId}`)).rematchOf as string | null | undefined) : rematchOf;
  if (!last) return undefined;
  if (nickname === undefined) return Object.entries(seats()).find(([id]) => id.startsWith(last))?.[1].token;
  const same = (name: string) => name.trim().toLowerCase() === nickname.trim().toLowerCase();
  for (const store of [localStorage, sessionStorage])
    try {
      const key = Object.keys(store).find((k) => k.startsWith(`bgc:shared:${last}`));
      const seat = key && loadHotSeats(key.slice('bgc:shared:'.length)).seats.find((s) => same(s.nickname));
      if (seat) return seat.token;
    } catch {}
  return undefined;
}

const mutesKey = (tableId: string) => `bgc:mutes:${tableId}`;

/** Seats this browser has muted at a table. */
export function mutedSeats(tableId: string): string[] {
  try {
    const list = JSON.parse(localStorage.getItem(mutesKey(tableId)) ?? '[]');
    return Array.isArray(list) ? list.filter((s) => typeof s === 'string') : [];
  } catch {
    return [];
  }
}

export function saveMutedSeats(tableId: string, list: string[]) {
  try {
    if (list.length) localStorage.setItem(mutesKey(tableId), JSON.stringify(list));
    else localStorage.removeItem(mutesKey(tableId));
  } catch {} // the mute lasts for this page only
}

export function clearHotSeats(tableId: string) {
  const key = `bgc:shared:${tableId}`;
  try { localStorage.removeItem(key); } catch {}
  try { sessionStorage.removeItem(key); } catch {}
}

export function updateSeatMeta(
  tableId: string,
  patch: { game?: string; status?: string; result?: MatchOutcomeResult; score?: number | null; endedAt?: number },
) {
  const prev = seats();
  const existing = prev[tableId];
  if (!existing) return;
  const next: SeatEntry = {
    ...existing,
    ...(patch.game ? { game: patch.game } : {}),
    ...(patch.status ? { status: patch.status } : {}),
    ...(patch.result !== undefined ? { result: patch.result } : {}),
    ...(patch.score !== undefined ? { score: patch.score } : {}),
    ...(patch.endedAt !== undefined ? { endedAt: patch.endedAt } : {}),
  };
  if (tableId in memorySeats) memorySeats[tableId] = next;
  try {
    localStorage.setItem('bgc:seats', JSON.stringify({ ...prev, [tableId]: next }));
  } catch {}
}

export function removeSeat(tableId: string) {
  const all = { ...seats() };
  const removed = all[tableId];
  delete memorySeats[tableId];
  saveMutedSeats(tableId, []);
  if (!(tableId in all)) return;
  delete all[tableId];
  try {
    localStorage.setItem('bgc:seats', JSON.stringify(all));
  } catch {}
  if (removed?.token) {
    try {
      dispatchEvent(new CustomEvent('bgc:seat-removed', { detail: { tableId, token: removed.token } }));
    } catch {}
  }
}

const rememberNickname = (nickname: string) => localStorage.setItem('bgc:nickname', nickname);

export const lastNickname = () => {
  try {
    return localStorage.getItem('bgc:nickname') ?? '';
  } catch {
    return '';
  }
};

/** The figure this browser's player chose, or undefined while the seat's own will do. */
export function myFigure(): FigureId | undefined {
  try {
    const kept = localStorage.getItem('bgc:figure');
    return isFigureId(kept) ? kept : undefined;
  } catch {
    return undefined;
  }
}
export function rememberFigure(figure: FigureId) {
  try {
    localStorage.setItem('bgc:figure', figure);
  } catch {}
}

let cachedTesterId: string | null = null;

/** Stable per-browser tester identifier so returning playtesters do not consume extra Phase 1 slots. */
export function testerId(): string {
  if (cachedTesterId) return cachedTesterId;
  try {
    const existing = localStorage.getItem('bgc:testerId');
    if (existing && existing.trim()) {
      cachedTesterId = existing.trim();
      return cachedTesterId;
    }
  } catch {}
  const generated = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `t-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
  cachedTesterId = generated;
  try {
    localStorage.setItem('bgc:testerId', generated);
  } catch {} // private mode: stable for this page session
  return generated;
}

export type ApiError = {
  error: string;
  status: number;
  code?: string;
  resetsAt?: string;
  openTableId?: string;
};

// One browser profile is one player in Phase 1 (no accounts), so settings are kept per profile (T-8).
const DEFAULT_SETTINGS: PlayerSettings = { text: 100, motion: '1x', muted: false, turnSound: true, notifications: false };
let current: PlayerSettings = (() => {
  try {
    return { ...DEFAULT_SETTINGS, ...JSON.parse(localStorage.getItem('bgc:settings') ?? '{}') };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
})();
export const settings = (): PlayerSettings => {
  try {
    const raw = localStorage.getItem('bgc:settings');
    if (raw !== null) {
      current = { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
    }
  } catch {}
  return current;
};

/** Keeps the settings and tells an open table, which forwards them to its game frame. */
export function saveSettings(s: PlayerSettings) {
  current = s;
  try {
    localStorage.setItem('bgc:settings', JSON.stringify(s));
  } catch {} // private mode: the settings last for this page only
  dispatchEvent(new Event('bgc:settings'));
}

const PUSH_WARN_KEY = 'bgc:push-warn-low-time';

/** Whether pre-timeout warning pushes (at 25% remaining time) are enabled on this device; defaults to true. */
export function pushWarnLowTime(): boolean {
  try {
    return localStorage.getItem(PUSH_WARN_KEY) !== '0';
  } catch {
    return true;
  }
}

export function setPushWarnLowTime(enabled: boolean) {
  try {
    localStorage.setItem(PUSH_WARN_KEY, enabled ? '1' : '0');
  } catch {}
  try {
    dispatchEvent(new Event('bgc:push-prefs'));
  } catch {}
}

/** Asks whoever holds a table: the host, or this device for a table that lives here. */
export function request(path: string, init: RequestInit = {}): Promise<Response> {
  return isLocal(path.split('/')[2] ?? '') ? localApi(init.method ?? 'GET', path, init.body as string | undefined) : fetch(apiUrl(path), init);
}

export const openSocket = (tableId: string, token: string | null): TableSocket =>
  isLocal(tableId) ? new LocalSocket(tableId) : (new WebSocket(wsUrl(tableId, token)) as TableSocket);

/** Closes a socket nobody listens to any more. One still connecting closes once it has opened: Firefox reports the other way as a failed connection. */
export function hangUp(ws: TableSocket) {
  ws.onmessage = ws.onclose = null;
  if (ws.readyState === 0 && !(ws instanceof LocalSocket)) ws.onopen = () => ws.close();
  else ws.close();
}

/** JSON from the runtime API, or `{error, status, code?, resetsAt?, openTableId?}` with a sentence a player can read. */
export async function api(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<any> {
  try {
    const res = await request(path, {
      method,
      headers: body === undefined ? headers : { ...headers, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json = await res.json().catch(() => ({}));
    if (res.ok) return json;
    const err: ApiError = {
      error: json.error ?? `The server answered ${res.status}.`,
      status: res.status,
    };
    if (typeof json.code === 'string') err.code = json.code;
    if (typeof json.resetsAt === 'string') err.resetsAt = json.resetsAt;
    if (typeof json.openTableId === 'string') err.openTableId = json.openTableId;
    return err;
  } catch {
    return { error: 'Board Game Commons could not reach the server. Check your connection and try again.', status: 0 } satisfies ApiError;
  }
}

/** Whether `token` has stopped holding a seat at this table: a bot plays it, or it moved to another device. False when the host can't say. */
export async function seatLost(tableId: string, token: string): Promise<boolean> {
  return (await api('GET', `/tables/${tableId}`, undefined, { authorization: `Bearer ${token}` })).seat === null;
}

/** Who is asking, so the host leaves out tables with someone this browser blocked, or who blocked it. */
export const asTester = () => ({ 'x-bgc-tester': testerId() });

export type Block = { id: string; nickname: string; created: number };
export const blockSeat = (tableId: string, token: string, seat: string): Promise<{ id: string } | ApiError> =>
  api('POST', `/tables/${tableId}/block`, { token, seat, testerId: testerId() });
export const unblock = (id: string): Promise<{ id: string } | ApiError> => api('DELETE', `/blocks/${id}`, undefined, asTester());
export const blocks = async (): Promise<Block[]> => (await api('GET', '/blocks', undefined, asTester())).blocks ?? [];
/** Sends one message, by its id. The host adds the messages before it from its own copy. */
export const reportMessage = (tableId: string, token: string, messageId: string): Promise<{ error?: string }> =>
  api('POST', `/tables/${tableId}/message-reports`, { token, messageId });

export const SEAT_LOST = 'This seat is no longer yours.';

/** Where the API lives: '' (this origin, the default) or another origin's URL (ticket 62). */
let base = '';
export function setApiBase(apiBase: string) {
  base = apiBase.replace(/\/+$/, '');
}
export const apiUrl = (path: string) => `${base}/api/v1${path}`;

export const wsUrl = (tableId: string, token: string | null = null) => {
  const query = token ? `?token=${encodeURIComponent(token)}` : '';
  const at = new URL(apiUrl(`/tables/${tableId}/ws${query}`), location.href);
  at.protocol = at.protocol === 'https:' ? 'wss:' : 'ws:';
  return at.href;
};

/** Joins an existing table with `nickname`, saves the seat token, and returns `{ token }` or `{ error }`.
 * `from` is this player's token at the table this one is the rematch of: their seat is kept for them. */
export async function joinTable(tableId: string, nickname: string, kind?: SeatKind, from?: string | null) {
  const existing = seats()[tableId];
  if (existing) return { token: existing.token };
  const j = await api('POST', `/tables/${tableId}/join`, { nickname, testerId: testerId(), figure: myFigure(), ...(from ? { from } : {}) });
  if (j.error) return j as ApiError;
  saveSeat(tableId, j.token, nickname, j.gameName, kind);
  return { token: j.token as string };
}

export type TableVisibility = 'private' | 'public';

export type OpenTableListing = {
  tableId: string;
  gameId: string;
  gameName: string;
  seats: number;
  humanSeatsTaken: number;
  botCount: number;
  openHumanSeats: number;
  hostNickname: string | null;
  turnSeconds: number | null;
  changedOptions?: ChangedOption[];
  created: number;
  joinUrl: string;
  visibility?: TableVisibility;
};

let localPlay = false;
export const playsLocally = () => localPlay;
/** Whether a table for one person and bots starts on this device. */
export function setLocalPlay(on: boolean) {
  localPlay = on;
}

/** Starts a table on a private link with bots in `bots`, seats this browser, and returns the table id. */
export async function startTable(linkToken: string, seatCount: number, bots: number[], nickname: string, turnSeconds?: number, botDifficulty?: BotDifficulty, visibility: TableVisibility = 'private', options?: OptionValues, kind?: SeatKind) {
  if (localPlay && bots.length === seatCount - 1 && !turnSeconds && visibility === 'private') {
    const here = await startLocalTable({ linkToken, seats: seatCount, bots, nickname, botDifficulty, options });
    // A browser that can't run or keep the game still plays it at a host's table.
    if (!('error' in here)) {
      try {
        if (kind?.remember !== false) rememberNickname(nickname);
      } catch {}
      return here;
    }
    if (navigator.onLine === false) return here;
  }
  const id = testerId();
  const t = await api('POST', '/tables', { linkToken, seats: seatCount, bots, ...(botDifficulty ? { botDifficulty } : {}), ...(options ? { options } : {}), turnSeconds, testerId: id, visibility, nickname });
  if (t.error) return t as ApiError;
  const j = await joinTable(t.tableId, nickname, kind);
  if ('error' in j) return j;
  return { tableId: t.tableId as string };
}
