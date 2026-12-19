// Playtest analytics per version (PRD R-6, ADR 0003), computed at read time from the catalog.
import type { Catalog, Table, Version } from './catalog.ts';

const round = (x: number, dp: number) => Math.round(x * 10 ** dp) / 10 ** dp;
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

/** A finished table is completed; an unfinished one is revoked with its version, else abandoned once `staleMs` quiet. */
function statusOf(t: Table, v: Version, now: number, staleMs: number) {
  if (t.ended !== null) return 'completed';
  if (v.revoked) return 'revoked';
  return now - (t.last_move ?? t.created) > staleMs ? 'abandoned' : 'inProgress';
}

export function versionAnalytics(catalog: Catalog, v: Version, now: number, staleMs: number) {
  const tables = catalog.tablesFor(v.version_id);
  const matches = { total: tables.length, completed: 0, abandoned: 0, inProgress: 0, revoked: 0 };
  for (const t of tables) matches[statusOf(t, v, now, staleMs)]++;
  const done = tables.filter((t) => t.ended !== null);
  const moves = done.map((t) => t.moves);
  const seconds = done.map((t) => (t.ended! - t.created) / 1000);

  // A solo win is 1, a shared win 1/winners for each winner, so a seat's rates over decided matches sum to 1.
  const seats = new Map<string, { seat: string; matches: number; wins: number; ties: number; credit: number }>();
  for (const t of done) {
    const winners: string[] = JSON.parse(t.winners!);
    for (let i = 0; i < t.seats; i++) {
      const seat = `s${i}`;
      const s = seats.get(seat) ?? seats.set(seat, { seat, matches: 0, wins: 0, ties: 0, credit: 0 }).get(seat)!;
      s.matches++;
      if (!winners.includes(seat)) continue;
      if (winners.length === 1) s.wins++;
      else s.ties++;
      s.credit += 1 / winners.length;
    }
  }
  const feedback = catalog.feedbackOn(v.version_id);
  const issueReports = catalog.issueReportsOn(v.version_id);
  return {
    versionId: v.version_id,
    semver: v.semver,
    created: v.created,
    revoked: v.revoked,
    matches,
    abandonmentRate: matches.completed + matches.abandoned ? round(matches.abandoned / (matches.completed + matches.abandoned), 4) : 0,
    matchLength: {
      avgMoves: done.length ? round(mean(moves), 2) : null,
      medianMoves: done.length ? median(moves) : null,
      avgDurationSeconds: done.length ? round(mean(seconds), 3) : null,
      medianDurationSeconds: done.length ? round(median(seconds), 3) : null,
    },
    winRateBySeat: [...seats.values()]
      .sort((a, b) => Number(a.seat.slice(1)) - Number(b.seat.slice(1)))
      .map(({ credit, ...s }) => ({ ...s, winRate: round(credit / s.matches, 4) })),
    feedback: {
      count: feedback.length,
      avgRating: feedback.length ? round(mean(feedback.map((f) => f.rating)), 2) : null,
      entries: feedback,
    },
    issueReports: {
      count: issueReports.length,
      entries: issueReports.map((r) => ({
        id: r.id,
        tableId: r.table_id,
        seat: r.seat,
        category: r.category,
        note: r.note,
        seq: r.seq,
        submitted: r.submitted,
      })),
    },
  };
}
