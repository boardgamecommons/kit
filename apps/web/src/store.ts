// The shell's only persistent state, in localStorage: this browser's seat tokens, one per table, and its settings.
import type { Settings } from '@boardgamecommons/core';

export type SeatEntry = { token: string; nickname: string; game?: string; status?: string };
type Seats = Record<string, SeatEntry>;

export function seats(): Seats {
  try {
    return JSON.parse(localStorage.getItem('bgc:seats') ?? '{}');
  } catch {
    return {};
  }
}

export function saveSeat(tableId: string, token: string, nickname: string, game?: string) {
  const prev = seats();
  const entry: SeatEntry = {
    token,
    nickname,
    ...(game ? { game } : prev[tableId]?.game ? { game: prev[tableId].game } : {}),
  };
  const all = { ...prev, [tableId]: entry };
  try {
    localStorage.setItem('bgc:seats', JSON.stringify(all));
    localStorage.setItem('bgc:nickname', nickname);
  } catch {} // private mode: the seat lasts for this page only
  return all[tableId];
}

export function updateSeatMeta(tableId: string, patch: { game?: string; status?: string }) {
  const prev = seats();
  const existing = prev[tableId];
  if (!existing) return;
  const next: SeatEntry = {
    ...existing,
    ...(patch.game ? { game: patch.game } : {}),
    ...(patch.status ? { status: patch.status } : {}),
  };
  try {
    localStorage.setItem('bgc:seats', JSON.stringify({ ...prev, [tableId]: next }));
  } catch {}
}

export function removeSeat(tableId: string) {
  const all = { ...seats() };
  if (!(tableId in all)) return;
  delete all[tableId];
  try {
    localStorage.setItem('bgc:seats', JSON.stringify(all));
  } catch {}
}

export const lastNickname = () => {
  try {
    return localStorage.getItem('bgc:nickname') ?? '';
  } catch {
    return '';
  }
};

// One browser profile is one player in Phase 1 (no accounts), so settings are kept per profile (T-8).
const DEFAULT_SETTINGS: Settings = { text: 100, motion: '1x', muted: false, turnSound: true, notifications: false };
let current: Settings = (() => {
  try {
    return { ...DEFAULT_SETTINGS, ...JSON.parse(localStorage.getItem('bgc:settings') ?? '{}') };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
})();
export const settings = (): Settings => {
  try {
    const raw = localStorage.getItem('bgc:settings');
    if (raw !== null) {
      current = { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
    }
  } catch {}
  return current;
};

/** Keeps the settings and tells an open table, which forwards them to its game frame. */
export function saveSettings(s: Settings) {
  current = s;
  try {
    localStorage.setItem('bgc:settings', JSON.stringify(s));
  } catch {} // private mode: the settings last for this page only
  dispatchEvent(new Event('bgc:settings'));
}

/** JSON from the runtime API, or `{error}` with a sentence a player can read. */
export async function api(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<any> {
  try {
    const res = await fetch(`${base}/api/v1${path}`, {
      method,
      headers: body === undefined ? headers : { ...headers, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json = await res.json().catch(() => ({}));
    return res.ok ? json : { status: res.status, error: json.error ?? `The server answered ${res.status}.` };
  } catch {
    return { error: 'Board Game Commons could not reach the server. Check your connection and try again.' };
  }
}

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

/** Joins an existing table with `nickname`, saves the seat token, and returns `{ token }` or `{ error }`. */
export async function joinTable(tableId: string, nickname: string) {
  const existing = seats()[tableId];
  if (existing) return { token: existing.token };
  const j = await api('POST', `/tables/${tableId}/join`, { nickname });
  if (j.error) return j as { error: string };
  saveSeat(tableId, j.token, nickname, j.gameName);
  return { token: j.token as string };
}

/** Starts a table on a private link with bots in `bots`, seats this browser, and returns the table id. */
export async function startTable(linkToken: string, seatCount: number, bots: number[], nickname: string, turnSeconds?: number) {
  const t = await api('POST', '/tables', { linkToken, seats: seatCount, bots, turnSeconds });
  if (t.error) return t as { error: string };
  const j = await joinTable(t.tableId, nickname);
  if ('error' in j) return j;
  return { tableId: t.tableId as string };
}
