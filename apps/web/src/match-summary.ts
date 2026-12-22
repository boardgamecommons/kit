// Pure post-game summary & queue outcome helpers: ranked standings, how a match ended for one seat, and duration/date formatting.
import type { Outcome, SeatId } from '@boardgamecommons/core';

/** `shared`: one of several winners, whether they tied or won as a team. `none`: nobody won, as when a co-op table loses. */
export type MatchOutcomeResult = 'win' | 'shared' | 'loss' | 'none';

export type StandingRow = {
  seat: SeatId;
  seatIndex: number;
  rank: number;
  score: number | null;
  isWinner: boolean;
};

/** Classifies a completed match outcome for a seated player, or null for spectators. */
export function computeMatchResult(winners: readonly SeatId[], seat: SeatId | null): MatchOutcomeResult | null {
  if (!seat) return null;
  if (winners.includes(seat)) return winners.length > 1 ? 'shared' : 'win';
  return winners.length === 0 ? 'none' : 'loss';
}

export function outcomeLabel(result: MatchOutcomeResult): string {
  return { win: 'Win', shared: 'Shared win', loss: 'Loss', none: 'No winner' }[result];
}

/** Builds ranked standings from `seats` and `outcome`, sorting lowest-first or highest-first so winners land at rank 1. */
export function buildStandings(seats: readonly SeatId[], outcome: Outcome): { rows: StandingRow[]; hasScores: boolean } {
  const winners = new Set(outcome.winners);
  const scores = outcome.scores;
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
      return a.seatIndex - b.seatIndex;
    });

  const rows: StandingRow[] = [];
  for (let i = 0; i < ordered.length; i++) {
    const cur = ordered[i];
    let rank = i + 1;
    if (i > 0) {
      const prev = ordered[i - 1];
      if (cur.isWinner && prev.isWinner && cur.score === prev.score) {
        rank = rows[i - 1].rank;
      } else if (!cur.isWinner && !prev.isWinner && cur.score === prev.score) {
        rank = rows[i - 1].rank;
      }
    }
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
