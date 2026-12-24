// How long a host keeps what players leave behind, and the sweep that deletes it afterwards (boardgamecommons#95). The
// catalogue and each room hold separate halves of a table, so a table's room is always dealt with first and its catalogue
// rows last: until those say so, the table is still due, and a sweep that stopped in between does it again.
import type { Catalog } from './catalog.ts';
import { fault, log } from './log.ts';
import { closeEnded } from './players.ts';

const DAY = 86_400_000;

/** Days each kind is kept. */
const DEFAULTS = {
  /** Chat, from the end of the game. */
  chat: 30,
  /** Chat a player took back, from when they did. Nobody sees it, but it can still be reported. */
  removedChat: 7,
  /** The recording of a voice note, from the end of the game. Its words are chat. */
  recordings: 1,
  /** A recording at a game still in play, from when it was sent. */
  recordingsInPlay: 30,
  /** Nicknames and browser ids at a table, from the end of the game. Seats are called Seat 1, Seat 2 and so on afterwards. */
  names: 30,
  /** A whole unfinished table, from its last move or its last new player. */
  unfinishedTables: 180,
  /** A seat recovery link or code, from its use or its expiry. */
  recoveryCodes: 1,
  /** The words of a rating. The number of stars stays with the game's results. */
  comments: 365,
  /** A player's report of a problem in the game. It also goes with an unfinished table. */
  issueReports: 365,
  /** A reported message, with the copy of the chat before it. */
  messageReports: 90,
  /** One player's block of another. */
  blocks: 730,
  /** An address on the waitlist. */
  waitlist: 365,
  /** The random id of a browser or player that was signed out or deleted, so that a backup can't bring it back. */
  endedIds: 35,
};
export type KeepDays = typeof DEFAULTS;
export type Kept = keyof KeepDays;

/** A turn clock may run for 30 days, and the monthly table limit counts this month's tables. A backup reaches back 30 days. */
const LEAST: Partial<KeepDays> = { unfinishedTables: 31, endedIds: 35 };
const MOST = 3650;

const SETTING = 'keep_days';
const LAST = 'last_sweep';

const saved = <T>(catalog: Catalog, k: string): T | null => JSON.parse(catalog.setting(k) ?? 'null');

export const keepDays = (catalog: Catalog): KeepDays => ({ ...DEFAULTS, ...saved<Partial<KeepDays>>(catalog, SETTING) });

/** What is wrong with the periods a host was given, or null. */
export function keepDaysProblem(days: unknown): string | null {
  if (typeof days !== 'object' || days === null || Array.isArray(days)) return 'keepDays must be an object, such as {"chat": 30}.';
  for (const [kind, value] of Object.entries(days)) {
    if (!Object.hasOwn(DEFAULTS, kind)) return `keepDays has no "${kind}". Use ${Object.keys(DEFAULTS).join(', ')}.`;
    const least = LEAST[kind as Kept] ?? 1;
    if (!Number.isSafeInteger(value) || value < least || value > MOST) return `keepDays.${kind} must be a whole number of days from ${least} to ${MOST}.`;
  }
  return null;
}

/** Saves periods `keepDaysProblem` has passed; the ones not sent stay as they are. */
export const setKeepDays = (catalog: Catalog, days: Partial<KeepDays>) => catalog.setSetting(SETTING, JSON.stringify({ ...saved<object>(catalog, SETTING), ...days }));

export type Swept = {
  started: number;
  /** Null while a sweep has more to do. */
  finished: number | null;
  /** How many of each kind it deleted. */
  removed: Record<string, number>;
  /** Tables whose room did not answer or was busy. The next sweep tries them again. */
  failed: number;
};
type Progress = Swept & { /** The last table dealt with. */ after: number };

export function lastSweep(catalog: Catalog): Swept | null {
  const last = saved<Progress>(catalog, LAST);
  if (!last) return null;
  const { after: _, ...swept } = last;
  return swept;
}

export type SweepCtx = { catalog: Catalog; room(tableId: string, op: string, body?: unknown): Promise<{ status: number; body: any }> };

const ROWS = 500;
const TABLES = 10;

/** One bounded batch. True once the sweep is finished; until then, call it again. */
export async function sweepBatch({ catalog, room }: SweepCtx, now = Date.now()): Promise<boolean> {
  const unfinished = saved<Progress>(catalog, LAST);
  const progress: Progress = unfinished?.finished === null ? unfinished : { started: now, finished: null, removed: {}, failed: 0, after: 0 };
  const count = (kind: string, n: number) => {
    if (n) progress.removed[kind] = (progress.removed[kind] ?? 0) + n;
  };
  const save = () => catalog.setSetting(LAST, JSON.stringify(progress));
  const days = keepDays(catalog);
  const before = Object.fromEntries(Object.entries(days).map(([kind, n]) => [kind, now - n * DAY])) as KeepDays;

  const rows = catalog.deleteOldRows(before, now, ROWS);
  for (const [kind, n] of Object.entries(rows)) count(kind, n);
  save();

  /** Null for a table a room no longer holds, which is as good as done. */
  const ask = async (tableId: string, op: string, body: object = {}) => {
    const r = await room(tableId, op, body);
    if (r.status !== 200 && r.status !== 404) throw new Error(r.body?.error ?? `the room answered ${r.status}`);
    return r.status === 200 ? r.body : null;
  };
  await closeEnded({ catalog, room }).catch((e) => log('sweep-failed', { op: 'browsers', ...fault(e) }));
  const due = catalog.dueTables(before, progress.after, TABLES);
  for (const { n, table_id: id } of due) {
    try {
      let parts = catalog.dueParts(id, before);
      if (parts?.unfinished) {
        // The room may know of a move, or of the game's end, whose report was lost. Then the table may not be due at all.
        const settled = await ask(id, 'settle');
        if (settled?.end) catalog.recordLostEnd(id, settled.end);
        parts = catalog.dueParts(id, before);
        if (parts?.unfinished) {
          const parent = catalog.rematchOf(id);
          if (parent) await ask(parent, 'unrematch', { tableId: id });
          if (settled) await ask(id, 'erase', { stands: settled.stands });
          const gone = catalog.deleteTable(id);
          count('unfinishedTables', 1);
          for (const [kind, k] of Object.entries(gone)) count(kind, k);
          parts = null;
        }
      }
      if (parts && (parts.chat || parts.names || parts.hidden || parts.recordings !== null)) {
        const cleared = await ask(id, 'clear', { chat: parts.chat, names: parts.names, hiddenBefore: before.removedChat, recordingsBefore: parts.recordings });
        count('chat', cleared?.messages ?? 0);
        count('recordings', cleared?.recordings ?? 0);
        count('names', catalog.markCleared(id, parts, { hidden: cleared?.hiddenFrom ?? null, recordings: cleared?.recordingsFrom ?? null }, now));
      }
    } catch (e) {
      progress.failed++;
      log('sweep-left-table', { table: id, ...fault(e) });
    }
    progress.after = n;
    save();
  }
  if (due.length === TABLES || Object.values(rows).includes(ROWS)) return false;
  progress.finished = now;
  save();
  return true;
}
