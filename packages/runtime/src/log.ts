// What a host writes to its log: one JSON object a line, so a log search can filter and count by field (boardgamecommons#100).
//
// A log is read by more people than a table is, and kept where the sweep can't reach it. So a line holds only the fields
// below. None takes free text: a name, a message, a token, a seed or a card could be in any sentence that came from a
// player or from a game's rules, an error's message included.

export type LogLevel = 'info' | 'warn' | 'error';

/** What can happen, and how bad it is. docs/runbook.md says what to do about each warning and error. */
const EVENTS = {
  request: 'info',
  'request-failed': 'error',
  'catalogue-unreachable': 'error',
  'room-unreachable': 'error',
  'internal-error': 'error',
  unwell: 'error',
  'socket-opened': 'info',
  'socket-refused': 'info',
  move: 'info',
  'move-refused': 'info',
  'move-failed': 'warn',
  'slow-move': 'warn',
  'rules-failed': 'warn',
  'rules-unavailable': 'error',
  'bots-stalled': 'warn',
  'turn-clock-failed': 'warn',
  'frames-not-sent': 'warn',
  'report-failed': 'warn',
  'push-failed': 'warn',
  'chat-not-checked': 'warn',
  'voice-not-written': 'warn',
  'rematch-not-announced': 'warn',
  'admission-failed': 'error',
  'sweep-left-table': 'warn',
  'browser-not-closed': 'warn',
  'player-not-forgotten': 'warn',
  'sweep-failed': 'error',
} as const satisfies Record<string, LogLevel>;
export type LogEvent = keyof typeof EVENTS;

export type LogFields = {
  /** The request, or the request that opened the socket, this came from. */
  request?: string;
  table?: string;
  /** A published version, `<game>@<version>+<digest>`. */
  version?: string;
  /** A route's pattern, never the address asked for: `POST tables/:id/join`. */
  route?: string;
  /** An operation of the room or the rules, named by the host's own code. */
  op?: string;
  /** A fixed word for why, named by the host's own code. */
  reason?: string;
  status?: number;
  ms?: number;
  seq?: number;
  /** How many moves bots made in answer. */
  botMoves?: number;
  /** From `fault`. */
  error?: string;
  at?: string[];
};

const RANK: Record<LogLevel, number> = { info: 0, warn: 1, error: 2 };
let least: LogLevel = 'info';

/** Leaves out whatever is less serious than this. */
export function setLogLevel(level: LogLevel) {
  least = level;
}

export function log(event: LogEvent, fields: LogFields = {}) {
  const level = EVENTS[event];
  if (RANK[level] >= RANK[least]) console[level](JSON.stringify({ time: new Date().toISOString(), level, event, ...fields }));
}

/** An error without its message: its class, its code if it has one, and the lines of code it came through. */
export function fault(e: unknown): Pick<LogFields, 'error' | 'at' | 'reason'> {
  if (!(e instanceof Error)) return { error: 'unknown' };
  const { code } = e as { code?: unknown };
  // The stack begins with the message, which may itself run over several lines.
  const from = e.message ? (e.stack ?? '').indexOf(e.message) : 0;
  const frames = from < 0 ? [] : (e.stack ?? '').slice(from + e.message.length).split('\n').map((l) => l.trim()).filter((l) => l.startsWith('at '));
  return {
    error: /^\w{1,40}$/.test(e.name) ? e.name : 'Error',
    ...(typeof code === 'string' && /^[A-Z][A-Z0-9_]{1,40}$/.test(code) ? { reason: code } : {}),
    ...(frames.length ? { at: frames.slice(0, 4) } : {}),
  };
}

/** Carries one id through the Platform, the host and the room, so their lines can be put together. */
export const REQUEST_HEADER = 'x-bgc-request';
/** Only a UUID is taken over: anything else a client sends could be a token, and would be logged. */
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
export function requestId(headers: { get(name: string): string | null }): string {
  const sent = headers.get(REQUEST_HEADER);
  return sent && UUID.test(sent) ? sent : crypto.randomUUID();
}

/** What a host counts by the day, for `GET status`. */
export const COUNTERS = ['failedMoves', 'refusedMoves', 'slowMoves', 'reconnects', 'refusedJoins', 'unwrittenNotes'] as const;
export type Counter = (typeof COUNTERS)[number];
export type Counts = Partial<Record<Counter, number>>;

/** Counts a room sent, or null if they are not that. */
export function countsFrom(body: unknown): Counts | null {
  const entries = typeof body === 'object' && body && !Array.isArray(body) ? Object.entries(body) : [];
  return entries.length && entries.every(([k, n]) => (COUNTERS as readonly string[]).includes(k) && Number.isSafeInteger(n) && n > 0) ? (body as Counts) : null;
}
