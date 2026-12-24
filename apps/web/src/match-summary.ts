// Pure post-game summary & queue outcome helpers: ranked standings, how a match ended for one seat, and duration/date formatting.
import type { Outcome, SeatId } from '@boardgamecommons/core';

type Teams = Record<SeatId, string>;

/** `shared`: one of several winners who aren't one team, or the whole table. `none`: nobody won. */
export type MatchOutcomeResult = 'win' | 'shared' | 'loss' | 'none';

export type StandingRow = {
  seat: SeatId;
  seatIndex: number;
  rank: number;
  score: number | null;
  isWinner: boolean;
};

/** Classifies a completed match outcome for a seated player, or null for spectators. */
export function computeMatchResult(outcome: Outcome, seat: SeatId | null, teams?: Teams): MatchOutcomeResult | null {
  if (!seat) return null;
  const { winners, together } = outcome;
  if (together) return together.won ? 'win' : 'loss';
  if (winners.includes(seat)) return winners.length > 1 && winningTeams(outcome, teams)?.length !== 1 ? 'shared' : 'win';
  return winners.length === 0 ? 'none' : 'loss';
}

/** The teams that won, when the winners are whole teams, or null. */
function winningTeams({ winners }: Outcome, teams?: Teams): string[] | null {
  if (!teams || !winners.length) return null;
  const won = [...new Set(winners.map((s) => teams[s]))];
  const whole = Object.keys(teams).filter((s) => won.includes(teams[s]));
  return won.every(Boolean) && whole.length === winners.length ? won : null;
}

/** Who won, when that is a team or the whole table: null when it is a list of players, or nobody. */
export function sideResult(outcome: Outcome, teams?: Teams): { who: string; won: boolean; several: boolean } | null {
  if (outcome.together) return { who: 'The table', won: outcome.together.won, several: false };
  const won = winningTeams(outcome, teams);
  return won && { who: won.length > 1 ? `${won.slice(0, -1).join(', ')} and ${won.at(-1)}` : won[0], won: true, several: won.length > 1 };
}

/** "Level 3 of 5", for a table that plays together. */
export function levelLabel({ together }: Outcome): string | null {
  if (together?.level === undefined) return null;
  return `Level ${together.level}${together.levels === undefined ? '' : ` of ${together.levels}`}`;
}

export function outcomeLabel(result: MatchOutcomeResult): string {
  return { win: 'Win', shared: 'Shared win', loss: 'Loss', none: 'No winner' }[result];
}

/** Builds ranked standings from `seats` and `outcome`, sorting lowest-first or highest-first so winners land at rank 1.
 * With team scores, each player stands beside their partners, at the team's rank and with its score. */
export function buildStandings(seats: readonly SeatId[], outcome: Outcome, teams?: Teams): { rows: StandingRow[]; hasScores: boolean } {
  const standings = rankSeats(seats, outcome, teams);
  if (!teams || !winningTeams(outcome, teams)) return standings;
  // A rank counts the teams ahead, not their players.
  const { rows } = standings;
  return { ...standings, rows: rows.map((r) => ({ ...r, rank: 1 + new Set(rows.filter((o) => o.rank < r.rank).map((o) => teams[o.seat])).size })) };
}

function rankSeats(seats: readonly SeatId[], outcome: Outcome, teams?: Teams): { rows: StandingRow[]; hasScores: boolean } {
  const winners = new Set(outcome.winners);
  const byTeam = teams && outcome.teamScores;
  const scores = byTeam ? Object.fromEntries(seats.map((s) => [s, byTeam[teams[s]]])) : outcome.scores;
  const hasScores = Boolean(
    scores && seats.some((s) => typeof scores[s] === 'number' && Number.isFinite(scores[s])),
  );

  if (!hasScores) {
    const ordered = seats
      .map((seat, seatIndex) => ({ seat, seatIndex, isWinner: winners.has(seat) }))
      .sort((a, b) => Number(b.isWinner) - Number(a.isWinner) || a.seatIndex - b.seatIndex);
    const loserRank = ordered.filter((r) => r.isWinner).length + 1;
    return {
      hasScores: false,
      rows: ordered.map((r) => ({
        seat: r.seat,
        seatIndex: r.seatIndex,
        rank: r.isWinner ? 1 : loserRank,
        score: null,
        isWinner: r.isWinner,
      })),
    };
  }

  const scoreOf = (seat: SeatId): number | null => {
    const raw = scores?.[seat];
    return typeof raw === 'number' && Number.isFinite(raw) ? raw : null;
  };

  // Infer sort direction so winners always land at rank 1 (e.g. Hearts lowest-first vs Terraces highest-first).
  const winnerScores = seats.filter((s) => winners.has(s)).map(scoreOf).filter((v): v is number => v !== null);
  const otherScores = seats.filter((s) => !winners.has(s)).map(scoreOf).filter((v): v is number => v !== null);
  let lowestFirst = false;
  if (winnerScores.length > 0 && otherScores.length > 0) {
    const bestWinner = Math.min(...winnerScores);
    const minOther = Math.min(...otherScores);
    const maxOther = Math.max(...otherScores);
    if (bestWinner < minOther || (bestWinner <= minOther && bestWinner < maxOther)) {
      lowestFirst = true;
    }
  }

  const ordered = seats
    .map((seat, seatIndex) => ({
      seat,
      seatIndex,
      score: scoreOf(seat),
      isWinner: winners.has(seat),
    }))
    .sort((a, b) => {
      if (a.isWinner !== b.isWinner) return a.isWinner ? -1 : 1;
      if (a.score !== null && b.score !== null && a.score !== b.score) {
        return lowestFirst ? a.score - b.score : b.score - a.score;
      }
      if (a.score !== null && b.score === null) return -1;
      if (a.score === null && b.score !== null) return 1;
      const [mine, theirs] = byTeam ? [teams[a.seat] ?? '', teams[b.seat] ?? ''] : ['', ''];
      return mine === theirs ? a.seatIndex - b.seatIndex : mine < theirs ? -1 : 1;
    });

  const rows: StandingRow[] = [];
  for (let i = 0; i < ordered.length; i++) {
    const cur = ordered[i];
    const prev = ordered[i - 1];
    const tied = prev && !prev.isWinner && cur.score === prev.score;
    const rank = cur.isWinner ? 1 : tied ? rows[i - 1].rank : i + 1; // winners share first place, whatever they scored
    rows.push({ ...cur, rank });
  }
  return { hasScores: true, rows };
}

/** Formats elapsed match duration cleanly (e.g. "42s", "11m 24s", "1h 12m"). */
export function formatDuration(durationMs: number | null | undefined): string | null {
  if (typeof durationMs !== 'number' || !Number.isFinite(durationMs) || durationMs < 0) return null;
  const totalSec = Math.floor(durationMs / 1000);
  if (totalSec < 60) return `${totalSec}s`;
  const hours = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (hours > 0) return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
  return `${mins}m ${secs}s`;
}

/** Formats a completion timestamp concisely for queue rows. */
export function formatCompletionDate(endedAt: number | null | undefined, now = Date.now()): string | null {
  if (typeof endedAt !== 'number' || !Number.isFinite(endedAt) || endedAt <= 0) return null;
  const end = new Date(endedAt);
  const ref = new Date(now);
  const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diffDays = Math.round((startOfDay(ref) - startOfDay(end)) / 86_400_000);
  if (diffDays === 0) return 'Today';
  if (diffDays === 1) return 'Yesterday';
  return end.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}
