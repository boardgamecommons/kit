// Playtest analytics per version (PRD R-6, ADR 0003), computed at read time from the catalog.
import { optionAllowed, optionChoices, type GameOption, type OptionValues } from '@boardgamecommons/core';
import type { Catalog, IssueReport, Table, Version } from './catalog.ts';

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

type FeedbackEntry = { seat: string; rating: number; comment: string | null; submitted: number };

/** A solo win is 1, a shared win 1/winners for each winner, so the seats' rates over decided matches sum to 1.
 * `ties` counts every shared win: a tie, a team's win and a whole table's. The catalogue keeps who won, not whether it was as a team. */
function winRates(done: Table[]) {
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
  return [...seats.values()]
    .sort((a, b) => Number(a.seat.slice(1)) - Number(b.seat.slice(1)))
    .map(({ credit, ...s }) => ({ ...s, winRate: round(credit / s.matches, 4) }));
}

/** The finished matches of each option, split by the value they were played with. One option at a time: whole combinations
 * would leave a few matches each. A table whose seat count can't change an option says nothing about it. */
function resultsByOption(v: Version, done: Table[]) {
  const options: GameOption[] = v.options ? JSON.parse(v.options) : [];
  const played = done.flatMap((t) => (t.options ? [{ t, values: JSON.parse(t.options) as OptionValues }] : []));
  return options.map((o) => ({
    id: o.id,
    label: o.label,
    values: optionChoices(o).flatMap(({ value, label }) => {
      const tables = played.filter(({ t, values }) => optionAllowed(o, t.seats) && values[o.id] === value).map(({ t }) => t);
      if (!tables.length) return [];
      return [{ value, text: label, default: value === o.default, matches: tables.length, medianMoves: median(tables.map((t) => t.moves)), winRateBySeat: winRates(tables) }];
    }),
  }));
}

function buildVersionAnalytics(v: Version, tables: Table[], feedback: FeedbackEntry[], issueReports: IssueReport[], now: number, staleMs: number) {
  const matches = { total: tables.length, completed: 0, abandoned: 0, inProgress: 0, revoked: 0 };
  for (const t of tables) matches[statusOf(t, v, now, staleMs)]++;
  matches.total += v.lapsed;
  matches[v.revoked ? 'revoked' : 'abandoned'] += v.lapsed;
  const done = tables.filter((t) => t.ended !== null);
  const moves = done.map((t) => t.moves);
  const seconds = done.map((t) => (t.ended! - (t.started ?? t.created)) / 1000);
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
    winRateBySeat: winRates(done),
    byOption: resultsByOption(v, done),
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

export function versionAnalytics(catalog: Catalog, v: Version, now: number, staleMs: number) {
  return buildVersionAnalytics(v, catalog.tablesFor(v.version_id), catalog.feedbackOn(v.version_id), catalog.issueReportsOn(v.version_id), now, staleMs);
}

export function gameAnalytics(catalog: Catalog, gameId: string, versions: Version[], now: number, staleMs: number) {
  if (!versions.length) return [];
  const tablesByVersion = new Map<string, Table[]>();
  for (const t of catalog.tablesForGame(gameId)) {
    let list = tablesByVersion.get(t.version_id);
    if (!list) tablesByVersion.set(t.version_id, (list = []));
    list.push(t);
  }
  const feedbackByVersion = new Map<string, FeedbackEntry[]>();
  for (const { version_id, ...entry } of catalog.feedbackForGame(gameId)) {
    let list = feedbackByVersion.get(version_id);
    if (!list) feedbackByVersion.set(version_id, (list = []));
    list.push(entry);
  }
  const issueReportsByVersion = new Map<string, IssueReport[]>();
  for (const { version_id, ...entry } of catalog.issueReportsForGame(gameId)) {
    let list = issueReportsByVersion.get(version_id);
    if (!list) issueReportsByVersion.set(version_id, (list = []));
    list.push(entry);
  }
  return versions.map((v) =>
    buildVersionAnalytics(
      v,
      tablesByVersion.get(v.version_id) ?? [],
      feedbackByVersion.get(v.version_id) ?? [],
      issueReportsByVersion.get(v.version_id) ?? [],
      now,
      staleMs,
    ),
  );
}
