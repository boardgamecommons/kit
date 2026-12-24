// Pure filtering, sorting, and pagination helpers for the full table move log drawer.
import type { GameEvent, SeatId } from '@boardgamecommons/core';

export interface PublicLogEntry {
  seq: number;
  seat: SeatId;
  events: GameEvent[];
  clientMoveId?: string;
}

export type LogSortOrder = 'newest' | 'oldest';

export const MOVE_LOG_PAGE_SIZE = 50;

export interface FormattedLogEntry {
  entry: PublicLogEntry;
  /** 1-based move index within the full chronological log. */
  moveIndex: number;
  seatName: string;
  text: string;
}

export interface MoveLogQuery {
  query: string;
  seat: SeatId | 'all';
  order: LogSortOrder;
  visibleCount: number;
}

export interface MoveLogPage {
  items: FormattedLogEntry[];
  totalMatches: number;
  totalEntries: number;
  hasMore: boolean;
  remaining: number;
}

/** Filters, sorts, and paginates the full move log without mutating the source array. */
export function queryMoveLog(
  entries: readonly PublicLogEntry[],
  opts: MoveLogQuery & {
    seatName: (seat: SeatId) => string;
    formatEntry: (entry: PublicLogEntry) => string;
  },
): MoveLogPage {
  const needle = opts.query.trim().toLowerCase();
  const formatted: FormattedLogEntry[] = entries.map((entry, idx) => ({
    entry,
    moveIndex: idx + 1,
    seatName: opts.seatName(entry.seat),
    text: opts.formatEntry(entry),
  }));

  const exactSeqMatch = /^#(\d+)$/.exec(needle);
  const exactSeq = exactSeqMatch ? Number(exactSeqMatch[1]) : null;

  const filtered = formatted.filter((item) => {
    // An answer nobody else is told of (Game.asking). It keeps its place in the count, which the replay goes by.
    if (item.entry.seat === '') return false;
    if (opts.seat !== 'all' && item.entry.seat !== opts.seat) return false;
    if (!needle) return true;
    if (exactSeq !== null) return item.entry.seq === exactSeq;
    return (
      item.text.toLowerCase().includes(needle) ||
      item.seatName.toLowerCase().includes(needle) ||
      String(item.entry.seq).includes(needle)
    );
  });

  const ordered = opts.order === 'newest' ? [...filtered].reverse() : filtered;
  const limit = Math.max(MOVE_LOG_PAGE_SIZE, opts.visibleCount);
  const items = ordered.slice(0, limit);
  const remaining = Math.max(0, ordered.length - items.length);

  return {
    items,
    totalMatches: ordered.length,
    totalEntries: entries.filter((e) => e.seat !== '').length,
    hasMore: remaining > 0,
    remaining,
  };
}
