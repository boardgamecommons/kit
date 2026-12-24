// The creator dashboard (PRD R-6, ADR 0003 (c)): playtest analytics per version, read with the private link.
import { useEffect, useState } from 'react';
import { api, type ApiError } from './store.ts';
import { formatResetUtc, RecoveryPanel } from './recovery.tsx';

type Rate = { seat: string; matches: number; wins: number; ties: number; winRate: number };
type VersionStats = {
  versionId: string; semver: string; revoked: string | null;
  matches: { total: number; completed: number; abandoned: number; inProgress: number; revoked: number };
  abandonmentRate: number;
  matchLength: { avgMoves: number | null; medianMoves: number | null; avgDurationSeconds: number | null; medianDurationSeconds: number | null };
  winRateBySeat: Rate[];
  /** Absent from a host older than game options. */
  byOption?: { id: string; label: string; values: { value: boolean | number | string; text: string; default: boolean; matches: number; medianMoves: number; winRateBySeat: Rate[] }[] }[];
  feedback: { count: number; avgRating: number | null; entries: { seat: string; rating: number; comment: string | null; submitted: number }[] };
  issueReports?: { count: number; entries: { id: number; tableId: string; seat: string; category: string; note: string; seq: number; submitted: number }[] };
};
type DashboardData = {
  gameId: string;
  name: string;
  testersUsed: number;
  testersLimit: number;
  monthlyTablesRemaining: number;
  monthlyTablesLimit: number;
  resetsAt: string;
  versions: VersionStats[];
};

const pct = (x: number) => `${Math.round(x * 1000) / 10}%`;
const or = (x: number | null, unit = '') => (x === null ? '–' : `${x}${unit}`);
const meterState = (used: number, limit: number): 'ok' | 'warning' | 'limit' => {
  if (limit <= 0 || used >= limit) return 'limit';
  if (used / limit >= 0.8) return 'warning';
  return 'ok';
};
const meterLabel = (state: 'ok' | 'warning' | 'limit') =>
  state === 'limit' ? 'Limit reached' : state === 'warning' ? 'Approaching limit' : null;
const fillWidth = (used: number, limit: number) =>
  limit <= 0 ? '100%' : `${Math.min(100, Math.max(0, Math.round((used / limit) * 100)))}%`;

export function Dashboard({ linkToken, onGameName }: { linkToken: string; onGameName?: (name: string) => void }) {
  const [data, setData] = useState<DashboardData | null>(null);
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

  const testersState = meterState(data.testersUsed, data.testersLimit);
  const testersStatus = meterLabel(testersState);
  const monthlyTablesUsed = Math.max(0, data.monthlyTablesLimit - data.monthlyTablesRemaining);
  const tablesState = meterState(monthlyTablesUsed, data.monthlyTablesLimit);
  const tablesStatus = meterLabel(tablesState);
  const capReachedError: ApiError | null =
    testersState === 'limit'
      ? { error: `This private link already has its ${data.testersLimit} testers.`, status: 403, code: 'TESTER_CAP_REACHED', resetsAt: data.resetsAt }
      : tablesState === 'limit'
        ? { error: 'This host has reached its monthly table limit.', status: 429, code: 'MONTHLY_TABLE_CAP_REACHED', resetsAt: data.resetsAt }
        : null;

  return (
    <div className={capReachedError ? 'dash dash-with-aside' : 'dash'} data-testid="analytics-dashboard" data-game-id={data.gameId}>
      <div className="dash-main">
        <h1>{data.name}: playtest results</h1>
        <section className="card quota-card" data-testid="quota-headroom">
          <div className="quota-head">
            <h2>Playtest quota &amp; headroom</h2>
            <span className="quota-badge">Phase 1</span>
          </div>
          <div className="quota-rows">
            <div className="quota-row" data-testid="quota-testers" data-state={testersState}>
              <div className="quota-row-top">
                <span className="quota-label">Distinct testers</span>
                <span className="quota-value">
                  {data.testersUsed} / {data.testersLimit} distinct testers
                  {testersStatus && <span className={`quota-status quota-status-${testersState}`}>{testersStatus}</span>}
                </span>
              </div>
              <div
                className="quota-track"
                role="progressbar"
                aria-label="Distinct testers used"
                aria-valuenow={data.testersUsed}
                aria-valuemin={0}
                aria-valuemax={data.testersLimit}
              >
                <div className={`quota-fill quota-fill-${testersState}`} style={{ width: fillWidth(data.testersUsed, data.testersLimit) }} />
              </div>
              <p className="quota-note">Returning players do not use extra slots.</p>
            </div>
            <hr className="quota-divider" />
            <div className="quota-row" data-testid="quota-tables" data-state={tablesState}>
              <div className="quota-row-top">
                <span className="quota-label">Monthly tables</span>
                <span className="quota-value">
                  {monthlyTablesUsed} of {data.monthlyTablesLimit} used · {data.monthlyTablesRemaining} remaining
                  {tablesStatus && <span className={`quota-status quota-status-${tablesState}`}>{tablesStatus}</span>}
                </span>
              </div>
              <div
                className="quota-track"
                role="progressbar"
                aria-label="Monthly tables used"
                aria-valuenow={monthlyTablesUsed}
                aria-valuemin={0}
                aria-valuemax={data.monthlyTablesLimit}
              >
                <div className={`quota-fill quota-fill-${tablesState}`} style={{ width: fillWidth(monthlyTablesUsed, data.monthlyTablesLimit) }} />
              </div>
              <p className="quota-note">Resets on {formatResetUtc(data.resetsAt)}.</p>
            </div>
          </div>
        </section>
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
              <thead><tr><th scope="col">Seat</th><th scope="col">Wins</th><th scope="col">Shared wins</th><th scope="col">Win rate</th></tr></thead>
              <tbody>
                {v.winRateBySeat.map((w) => (
                  <tr key={w.seat} data-testid="seat-win-rate" data-seat={w.seat} data-matches={w.matches} data-wins={w.wins} data-ties={w.ties} data-win-rate={w.winRate}>
                    <th scope="row">Seat {Number(w.seat.slice(1)) + 1}</th><td>{w.wins}</td><td>{w.ties}</td><td>{pct(w.winRate)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {v.byOption?.filter((o) => o.values.length > 0).map((o) => (
              <table key={o.id} className="seat-rates" data-testid="option-results" data-option={o.id}>
                <caption>{o.label}</caption>
                <thead>
                  <tr>
                    <th scope="col">Played as</th><th scope="col">Matches</th><th scope="col">Median moves</th>
                    <th scope="col">Win rate by seat</th>
                  </tr>
                </thead>
                <tbody>
                  {o.values.map((x) => (
                    <tr key={String(x.value)} data-testid="option-result" data-value={String(x.value)} data-matches={x.matches}>
                      <th scope="row">{x.text}</th><td>{x.matches}</td><td>{x.medianMoves}</td>
                      <td>{x.winRateBySeat.map((w) => pct(w.winRate)).join(' · ')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ))}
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
      {capReachedError && (
        <aside className="dash-aside">
          <RecoveryPanel error={capReachedError} linkToken={linkToken} audience="host" />
        </aside>
      )}
    </div>
  );
}
