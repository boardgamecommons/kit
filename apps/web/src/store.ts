// The shell's only persistent state: this browser's seat tokens, one per table, in localStorage.
type Seats = Record<string, { token: string; nickname: string }>;

export function seats(): Seats {
  try {
    return JSON.parse(localStorage.getItem('bf:seats') ?? '{}');
  } catch {
    return {};
  }
}

export function saveSeat(tableId: string, token: string, nickname: string) {
  const all = { ...seats(), [tableId]: { token, nickname } };
  try {
    localStorage.setItem('bf:seats', JSON.stringify(all));
    localStorage.setItem('bf:nickname', nickname);
  } catch {} // private mode: the seat lasts for this page only
  return all[tableId];
}

export const lastNickname = () => {
  try {
    return localStorage.getItem('bf:nickname') ?? '';
  } catch {
    return '';
  }
};

/** JSON from the runtime API, or `{error}` with a sentence a player can read. */
export async function api(method: string, path: string, body?: unknown): Promise<any> {
  try {
    const res = await fetch(`/api/v1${path}`, {
      method,
      headers: body === undefined ? {} : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json = await res.json().catch(() => ({}));
    return res.ok ? json : { error: json.error ?? `The server answered ${res.status}.` };
  } catch {
    return { error: 'Boardfolk could not reach the server. Check your connection and try again.' };
  }
}

export const wsUrl = (tableId: string, token: string) =>
  `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/v1/tables/${tableId}/ws?token=${encodeURIComponent(token)}`;

/** Starts a table on a private link with bots in `bots`, seats this browser, and returns the table id. */
export async function startTable(linkToken: string, seatCount: number, bots: number[], nickname: string) {
  const t = await api('POST', '/tables', { linkToken, seats: seatCount, bots });
  if (t.error) return t as { error: string };
  const j = await api('POST', `/tables/${t.tableId}/join`, { nickname });
  if (j.error) return j as { error: string };
  saveSeat(t.tableId, j.token, nickname);
  return { tableId: t.tableId as string };
}
