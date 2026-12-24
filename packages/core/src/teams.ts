// Teams as a game declares them, and who hears what is said to one.
import type { Outcome, SeatId } from './types.ts';

const plain = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const count = (n: unknown): boolean => Number.isInteger(n) && (n as number) >= 0;

/** What is wrong with what a game says of its teams, in words for its Designer, or null. */
export function teamsProblem(teams: unknown, chat: unknown): string | null {
  if (teams !== undefined && (!plain(teams) || Object.values(teams).some((t) => typeof t !== 'string' || t !== t.trim() || !t || t.length > 24 || /\p{C}/u.test(t))))
    return "teams must give each seat its team's name, of 1 to 24 characters.";
  if (chat === undefined) return null;
  if (!Array.isArray(chat) || chat.some((s) => typeof s !== 'string')) return 'teamChat must be a list of seats.';
  return teams === undefined && chat.length ? 'teamChat needs teams.' : null;
}

/** What is wrong with the parts of an outcome that are for teams and for a table that plays together, or null. */
export function outcomeProblem(o: Outcome | null): string | null {
  if (o?.teamScores !== undefined && (!plain(o.teamScores) || Object.values(o.teamScores).some((n) => typeof n !== 'number' || !Number.isFinite(n)))) return 'teamScores must give each team a number.';
  const t = o?.together;
  if (t === undefined) return null;
  if (!plain(t) || typeof t.won !== 'boolean' || (t.level !== undefined && !count(t.level)) || (t.levels !== undefined && (!count(t.levels) || t.level === undefined || t.level > t.levels)))
    return 'together must be { won } with, if you like, a level from 0 and the number of levels.';
  return t.won === o!.winners.length > 0 ? null : 'A table that wins together has every seat in winners, and one that loses has none.';
}

/** Whether `together` agrees with `winners`: everyone at the table, or nobody. */
export const togetherHolds = (o: Outcome | null, seats: readonly SeatId[]): boolean =>
  !o?.together || (o.together.won ? seats.every((s) => o.winners.includes(s)) : !o.winners.length);

/** The team `seat` may write to alone just now, and every seat that hears it. Null when it may not, has no team or is a spectator. */
export function teamTalk(status: { teams?: Record<SeatId, string>; teamChat?: SeatId[] }, seats: readonly SeatId[], seat: SeatId | null): { team: string; seats: SeatId[] } | null {
  const team = seat === null || !status.teamChat?.includes(seat) ? undefined : status.teams?.[seat];
  if (typeof team !== 'string') return null;
  const side = seats.filter((s) => status.teams![s] === team);
  return side.length > 1 ? { team, seats: side } : null;
}
