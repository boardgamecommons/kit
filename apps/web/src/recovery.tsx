// Structured recovery panel for Phase 1 quota caps (403 tester cap, 429 monthly table cap, 409 table full)
// and optional E-4 / E-5 early-access waitlist interest capture.
import { useId, useState, type FormEvent } from 'react';
import { api, type ApiError } from './store.ts';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

/** Formats an ISO UTC timestamp as "1 Jan at 00:00 UTC". */
export function formatResetUtc(iso?: string): string {
  if (!iso) return 'the 1st of next month at 00:00 UTC';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'the 1st of next month at 00:00 UTC';
  const day = d.getUTCDate();
  const month = MONTHS[d.getUTCMonth()];
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${day} ${month} at ${hh}:${mm} UTC`;
}

/** Human-readable countdown until `iso` (e.g. "in 11 days" or "in 6 hours"). */
export function formatCountdown(iso?: string, now = Date.now()): string {
  if (!iso) return '';
  const diffMs = new Date(iso).getTime() - now;
  if (!Number.isFinite(diffMs) || diffMs <= 0) return 'soon';
  const hours = Math.ceil(diffMs / 3_600_000);
  if (hours < 24) return `in ${hours} ${hours === 1 ? 'hour' : 'hours'}`;
  const days = Math.ceil(diffMs / 86_400_000);
  return `in ${days} ${days === 1 ? 'day' : 'days'}`;
}

export function isCapError(err: ApiError | null | undefined): boolean {
  if (!err) return false;
  return err.code === 'TESTER_CAP_REACHED'
    || err.code === 'MONTHLY_TABLE_CAP_REACHED'
    || err.code === 'TABLE_FULL';
}

type Tier = 'creator_pro' | 'host_pass';

export function RecoveryPanel({
  error,
  linkToken,
  audience = 'player',
  onWatch,
  onDismiss,
}: {
  error: ApiError;
  linkToken?: string;
  audience?: 'host' | 'player';
  onWatch?: () => void;
  onDismiss?: () => void;
}) {
  const isTesterCap = error.code === 'TESTER_CAP_REACHED';
  const isTableCap = error.code === 'MONTHLY_TABLE_CAP_REACHED';
  const isFull = error.code === 'TABLE_FULL';

  const [tier, setTier] = useState<Tier>(isTableCap ? 'host_pass' : 'creator_pro');
  const [contact, setContact] = useState('');
  const [busy, setBusy] = useState(false);
  const [waitlistError, setWaitlistError] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const emailId = useId();
  const radioName = useId();

  if (!isCapError(error)) {
    return <p className="msg" data-testid="message" role="alert">{error.error}</p>;
  }

  const resetDate = formatResetUtc(error.resetsAt);
  const countdown = formatCountdown(error.resetsAt);

  const heading = isTesterCap
    ? 'Playtest invite limit reached'
    : isTableCap
      ? 'Monthly table limit reached'
      : 'Table is full';

  const explanation = isTesterCap
    ? 'This private link has reached its 50-tester invite limit. Returning testers can keep playing.'
    : isTableCap
      ? `This host has reached its monthly table limit. New tables unlock on ${resetDate}${countdown ? ` (${countdown})` : ''}.`
      : 'All seats are occupied. Returning players can restore their seat below.';

  const showWaitlist = audience === 'host' && (isTesterCap || isTableCap);
  const showActions = Boolean(onWatch || error.openTableId || (isFull && linkToken));

  const submitWaitlist = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setWaitlistError('');
    const r = await api('POST', '/waitlist', { contact: contact.trim(), tier });
    setBusy(false);
    if (r.error) setWaitlistError(r.error);
    else setSubmitted(true);
  };

  return (
    <section
      className="card recovery-panel"
      data-testid="recovery-panel"
      data-error-code={error.code}
      aria-label={heading}
    >
      <div className="recovery-callout" role="alert" data-testid="message">
        <div className="recovery-callout-head">
          <svg className="recovery-icon" viewBox="0 0 20 20" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="10" cy="10" r="8" />
            <path d="M10 9v4.5M10 6.2h.01" />
          </svg>
          <div className="recovery-callout-body">
            <h2>{heading}</h2>
            <p>{explanation}</p>
          </div>
          {onDismiss && (
            <button type="button" className="quiet recovery-dismiss" aria-label="Dismiss limit notice" onClick={onDismiss}>
              Close
            </button>
          )}
        </div>
      </div>

      {showActions && (
        <div className="recovery-actions">
          {onWatch && (
            <button type="button" className="primary recovery-action" data-testid="watch-live" onClick={onWatch}>
              Watch live
            </button>
          )}
          {error.openTableId && (
            <a className="btn secondary recovery-action" data-testid="join-open-table" href={`/t/${error.openTableId}`}>
              Join an open table
            </a>
          )}
          {isFull && linkToken && (
            <a className="btn secondary recovery-action" data-testid="start-new-table" href={`/g/${linkToken}`}>
              Start a new table
            </a>
          )}
        </div>
      )}

      {showWaitlist && (
        <div className="waitlist-section">
          <h3>Need more testers or tables?</h3>
          {submitted ? (
            <p className="waitlist-confirm" data-testid="waitlist-confirmation" role="status">
              You are on the early-access waitlist. We will notify you when your selected tier opens.
            </p>
          ) : (
            <form className="waitlist-form" data-testid="waitlist-form" onSubmit={submitWaitlist}>
              <fieldset className="waitlist-tiers">
                <legend className="sr-only">Choose an early-access tier</legend>
                <label className="waitlist-option" data-checked={String(tier === 'creator_pro')}>
                  <input
                    type="radio"
                    name={radioName}
                    value="creator_pro"
                    checked={tier === 'creator_pro'}
                    onChange={() => setTier('creator_pro')}
                  />
                  <span>Creator Pro (US$10/mo · 500 testers)</span>
                </label>
                <label className="waitlist-option" data-checked={String(tier === 'host_pass')}>
                  <input
                    type="radio"
                    name={radioName}
                    value="host_pass"
                    checked={tier === 'host_pass'}
                    onChange={() => setTier('host_pass')}
                  />
                  <span>Host Pass (A$60/yr · unlimited tables)</span>
                </label>
              </fieldset>
              <div>
                <label className="sr-only" htmlFor={emailId}>Email address</label>
                <input
                  id={emailId}
                  name="contact"
                  type="email"
                  autoComplete="email"
                  required
                  placeholder="you@studio.com"
                  value={contact}
                  onChange={(e) => setContact(e.target.value)}
                />
              </div>
              {waitlistError && <p className="msg" role="alert">{waitlistError}</p>}
              <button type="submit" className="primary" data-testid="waitlist-submit" aria-busy={busy || undefined} disabled={busy}>
                {busy ? 'Joining waitlist…' : 'Join early-access waitlist'}
              </button>
            </form>
          )}
        </div>
      )}
    </section>
  );
}
