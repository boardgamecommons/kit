// "Play with people" (boardgamecommons#117): the settings of a public table, where strangers wait for each other. The Catalog chooses the
// seat (catalog.ts, api.ts), and the room lets go of a seat whose player left (worker/index.ts).
import type { Pace, SeatId } from '@boardgamecommons/core';

/** What a room is told about such a table. A table made by hand keeps its own turn clock, or none. */
export type QuickMatch = {
  pace: Pace;
  /** How long somebody who isn't at the table has for their first move before a bot has their seat. */
  firstMoveSeconds: number;
  /** While the table waits, a player whose page has been gone this long gives way when somebody else arrives. Null: never. */
  goneMs: number | null;
  /** The same for a player with alerts on, who was told they could leave. */
  goneWithAlertsMs: number | null;
};
/** The turn clock is for a table that "Play with people" opens. */
export type PaceRules = Omit<QuickMatch, 'pace'> & { turnSeconds: number };

const DAY = 86_400;
export const PACES: Record<Pace, PaceRules> = {
  live: { turnSeconds: 120, firstMoveSeconds: 60, goneMs: 2 * 60_000, goneWithAlertsMs: 15 * 60_000 },
  slow: { turnSeconds: DAY, firstMoveSeconds: DAY, goneMs: null, goneWithAlertsMs: null },
};
export const isPace = (p: unknown): p is Pace => p === 'live' || p === 'slow';

/** A table somebody made by hand is one to take your time at from this turn clock up. Without a clock, people expect to play now. */
const SLOW_FROM_SECONDS = 3600;
export const paceOf = (turnSeconds: number | undefined): Pace => (turnSeconds !== undefined && turnSeconds >= SLOW_FROM_SECONDS ? 'slow' : 'live');
/** How long a table that waits is still offered: past this, whoever made it has most likely forgotten it. */
export const WAITS_FOR_MS: Record<Pace, number> = { live: DAY * 1000, slow: 7 * DAY * 1000 };
/** Whoever made a table takes their own seat with a second request. An empty table this old isn't waiting for that any more. */
export const HOST_SITS_MS = 60_000;

/** Somebody counts as playing at a table with a move this recent. */
export const PLAYING_MS = 5 * 60_000;
/** Fewer people than this are never shown as a number. */
export const FEWEST_SHOWN = 3;

/** A seat given up before the match, for somebody else to take. `joined` says whose it was, so that a late report never takes the
 * next player's seat. */
export type ReleasedSeat = { seat: SeatId; joined: number };
export const isReleased = (r: unknown): r is ReleasedSeat[] =>
  Array.isArray(r) && r.every((s) => typeof s?.seat === 'string' && /^s\d+$/.test(s.seat) && Number.isInteger(s.joined));
