// The shell's only persistent state, in localStorage: this browser's seat tokens, one per table, and its settings.
import type { Settings } from '@boardgamecommons/core';

type Seats = Record<string, { token: string; nickname: string }>;

export function seats(): Seats {
  try {
    return JSON.parse(localStorage.getItem('bgc:seats') ?? '{}');
  } catch {
    return {};
  }
}

export function saveSeat(tableId: string, token: string, nickname: string) {
  const all = { ...seats(), [tableId]: { token, nickname } };
  try {
    localStorage.setItem('bgc:seats', JSON.stringify(all));
    localStorage.setItem('bgc:nickname', nickname);
  } catch {} // private mode: the seat lasts for this page only
  return all[tableId];
}

export function removeSeat(tableId: string) {
  const all = { ...seats() };
  if (!(tableId in all)) return;
  delete all[tableId];
  try {
    localStorage.setItem('bgc:seats', JSON.stringify(all));
  } catch {} // private mode: ignore storage errors
}

export const lastNickname = () => {
  try {
    return localStorage.getItem('bgc:nickname') ?? '';
  } catch {
    return '';
  }
};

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

/** JSON from the runtime API, or `{error, status, code?, resetsAt?, openTableId?}` with a sentence a player can read. */
export async function api(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<any> {
  try {
    const res = await fetch(`${base}/api/v1${path}`, {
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

/** Where the API lives: '' (this origin, the default) or another origin's URL (ticket 62). */
let base = '';
export function setApiBase(apiBase: string) {
  base = apiBase.replace(/\/+$/, '');
}
export const apiUrl = (path: string) => `${base}/api/v1${path}`;

export const wsUrl = (tableId: string, token: string) => {
  const at = new URL(apiUrl(`/tables/${tableId}/ws?token=${encodeURIComponent(token)}`), location.href);
  at.protocol = at.protocol === 'https:' ? 'wss:' : 'ws:';
  return at.href;
};

/** Starts a table on a private link with bots in `bots`, seats this browser, and returns the table id. */
export async function startTable(linkToken: string, seatCount: number, bots: number[], nickname: string, turnSeconds?: number) {
  const id = testerId();
  const t = await api('POST', '/tables', { linkToken, seats: seatCount, bots, turnSeconds, testerId: id });
  if (t.error) return t as ApiError;
  const j = await api('POST', `/tables/${t.tableId}/join`, { nickname, testerId: id });
  if (j.error) return j as ApiError;
  saveSeat(t.tableId, j.token, nickname);
  return { tableId: t.tableId as string };
}
