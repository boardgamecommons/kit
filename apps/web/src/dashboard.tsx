// The creator dashboard (PRD R-6, ADR 0003 (c)): playtest analytics per version, read with the private link.
import { useEffect, useState } from 'react';
import { api } from './store.ts';

type Rate = { seat: string; matches: number; wins: number; ties: number; winRate: number };
type VersionStats = {
  versionId: string; semver: string; revoked: string | null;
  matches: { total: number; completed: number; abandoned: number; inProgress: number; revoked: number };
  abandonmentRate: number;
  matchLength: { avgMoves: number | null; medianMoves: number | null; avgDurationSeconds: number | null; medianDurationSeconds: number | null };
  winRateBySeat: Rate[];
  feedback: { count: number; avgRating: number | null; entries: { seat: string; rating: number; comment: string | null; submitted: number }[] };
  issueReports?: { count: number; entries: { id: number; tableId: string; seat: string; category: string; note: string; seq: number; submitted: number }[] };
};

const pct = (x: number) => `${Math.round(x * 1000) / 10}%`;
const or = (x: number | null, unit = '') => (x === null ? '–' : `${x}${unit}`);

export function Dashboard({ linkToken, onGameName }: { linkToken: string; onGameName?: (name: string) => void }) {
  const [data, setData] = useState<{ gameId: string; name: string; versions: VersionStats[] } | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (data?.name) onGameName?.(data.name);
  }, [data?.name, onGameName]);
  useEffect(() => {
    (async () => {
      const link = await api('GET', `/links/${linkToken}`);
      if (link.error) return setError(link.error);
      const r = await api('GET', `/games/${encodeURIComponent(link.gameId)}/analytics`, undefined, { authorization: `Bearer ${linkToken}` });
      r.error ? setError(r.error) : setData(r);
    })();
  }, [linkToken]);
  if (!data) return <section className="card">{error ? <p className="msg" role="alert">{error}</p> : <p>Loading playtest results…</p>}</section>;
  return (
    <div className="dash" data-testid="analytics-dashboard" data-game-id={data.gameId}>
      <h1>{data.name}: playtest results</h1>
      {data.versions.map((v) => (
        <section key={v.versionId} className="card" data-testid="version-analytics" data-version-id={v.versionId} data-semver={v.semver}>
          <h2>Version {v.semver}{v.revoked ? ' (withdrawn)' : ''}</h2>
          <dl className="stats">
            <div data-testid="metric-matches" data-total={v.matches.total} data-completed={v.matches.completed} data-abandoned={v.matches.abandoned} data-in-progress={v.matches.inProgress}>
              <dt>Matches</dt>
              <dd>{v.matches.total}: {v.matches.completed} finished, {v.matches.abandoned} abandoned, {v.matches.inProgress} in play</dd>
            </div>
            <div data-testid="metric-abandonment" data-rate={v.abandonmentRate}>
              <dt>Abandonment</dt>
              <dd>{pct(v.abandonmentRate)}</dd>
            </div>
            <div data-testid="metric-length" data-avg-moves={v.matchLength.avgMoves ?? ''} data-median-moves={v.matchLength.medianMoves ?? ''}
              data-avg-seconds={v.matchLength.avgDurationSeconds ?? ''} data-median-seconds={v.matchLength.medianDurationSeconds ?? ''}>
              <dt>Match length (average, median)</dt>
              <dd>{or(v.matchLength.avgMoves)}, {or(v.matchLength.medianMoves)} moves; {or(v.matchLength.avgDurationSeconds, ' s')}, {or(v.matchLength.medianDurationSeconds, ' s')}</dd>
            </div>
          </dl>
          <table className="seat-rates">
            <caption>Win rate by seat, finished matches; a shared win counts as a fraction</caption>
            <thead><tr><th scope="col">Seat</th><th scope="col">Wins</th><th scope="col">Ties</th><th scope="col">Win rate</th></tr></thead>
            <tbody>
              {v.winRateBySeat.map((w) => (
                <tr key={w.seat} data-testid="seat-win-rate" data-seat={w.seat} data-matches={w.matches} data-wins={w.wins} data-ties={w.ties} data-win-rate={w.winRate}>
                  <th scope="row">Seat {Number(w.seat.slice(1)) + 1}</th><td>{w.wins}</td><td>{w.ties}</td><td>{pct(w.winRate)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p data-testid="feedback-summary" data-count={v.feedback.count} data-avg-rating={v.feedback.avgRating ?? ''}>
            {v.feedback.count ? `${v.feedback.count} rating${v.feedback.count === 1 ? '' : 's'}, average ${v.feedback.avgRating} of 5.` : 'No ratings yet.'}
          </p>
          <ul className="comments">
            {v.feedback.entries.map((f, i) => (
              <li key={i} data-testid="feedback-entry">
                <b>{f.rating} of 5</b> from seat {Number(f.seat.slice(1)) + 1}{f.comment ? `: ${f.comment}` : ''}
              </li>
            ))}
          </ul>
          <p data-testid="issue-reports-summary" data-count={v.issueReports?.count ?? 0}>
            {v.issueReports?.count
              ? `${v.issueReports.count} bug report${v.issueReports.count === 1 ? '' : 's'} submitted.`
              : 'No bug reports yet.'}
          </p>
          {v.issueReports && v.issueReports.entries.length > 0 && (
            <ul className="comments issue-reports">
              {v.issueReports.entries.map((r) => (
                <li key={r.id} data-testid="issue-report-entry">
                  <b>[{r.category}]</b> seat {Number(r.seat.slice(1)) + 1} · move #{r.seq}: {r.note}
                </li>
              ))}
            </ul>
          )}
        </section>
      ))}
    </div>
  );
}
