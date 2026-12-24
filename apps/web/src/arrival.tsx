// What an invited guest meets at /t/:tableId: the game, who is at the table and one question, beside the table itself.
// The table is already loading behind it (table.tsx), so taking a seat never waits for a download.
import { useContext, useEffect, useRef, useState, type FormEvent } from 'react';
import { ChangedOptions } from './options.tsx';
import { RecoveryPanel, isCapError } from './recovery.tsx';
import { AccountContext, useSeating } from './account.tsx';
import { api, lastSeatToken, myFigure, saveSeat, testerId, type ApiError, type LocalSeat } from './store.ts';
import type { TableInfo } from './table.tsx';

/** The game and its host, from what the host says about the table: "Hex with Priya". */
export function arrivalTitle(info: Pick<TableInfo, 'gameName' | 'seats'> | null): string {
  if (!info) return 'Opening table…';
  const host = info.seats.find((s) => !s.bot && s.nickname)?.nickname?.trim();
  return `${info.gameName?.trim() || 'Table'}${host ? ` with ${host}` : ''}`;
}

export function Arrival({ tableId, info, onSeated, onWatch, initialError = '', looking = null }: {
  tableId: string;
  info: TableInfo | null;
  onSeated(seat: LocalSeat): void;
  onWatch(): void;
  initialError?: string;
  /** Set while a signed-in player's own seat here is being looked for, or once that could not be done. Asking them to sit down
   * now could give them a second seat. */
  looking?: null | { failed: boolean; again(): void; asGuest(): void };
}) {
  const seating = useSeating();
  const signedIn = useContext(AccountContext) !== null;
  const [error, setError] = useState<ApiError | null>(initialError ? { error: initialError, status: 0 } : null);
  const [busy, setBusy] = useState<'join' | 'reclaim' | null>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  // A mouse means a keyboard is at hand, so typing can start at once. On a phone the keyboard would cover the table.
  useEffect(() => {
    if (matchMedia('(pointer: fine)').matches) nameRef.current?.focus({ preventScroll: true });
  }, []);

  // A recovered seat may be anybody's, on anybody's computer, so it stays a guest's until the player puts it in their account.
  const send = async (kind: 'join' | 'reclaim', body: Record<string, string | undefined>) => {
    setBusy(kind);
    setError(null);
    // Someone back from the last table may have come by the link and not by its button.
    const from = kind === 'join' ? await lastSeatToken(tableId, info?.rematchOf) : undefined;
    const r = await api('POST', `/tables/${tableId}/${kind}`, { ...body, ...(from ? { from, guest: seating.guest } : {}) });
    setBusy(null);
    if (r.error) setError(r);
    else onSeated(saveSeat(tableId, r.token, r.nickname ?? body.nickname ?? '', r.gameName, { remember: !seating.name, guest: seating.guest || (kind === 'reclaim' && signedIn) }));
  };
  const onSubmit = (kind: 'join' | 'reclaim') => (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const field = (name: string) => String(new FormData(e.currentTarget).get(name) ?? '').trim();
    void send(kind, kind === 'join' ? { nickname: seating.name ?? field('nickname'), testerId: testerId(), figure: myFigure() } : { code: field('code'), testerId: testerId() });
  };

  const openSeats = info?.seats.filter((s) => !s.bot && s.nickname === null).length ?? 0;
  const lostRace = error?.code === 'TABLE_FULL';
  const full = lostRace || (info !== null && openSeats === 0);
  const capped = isCapError(error) && !lostRace;
  const openTableId = error?.openTableId ?? info?.openTableId;
  const status = !info || (looking && !looking.failed) ? '\u00a0'
    : info.revoked ? 'Withdrawn'
    : full ? (info.phase === 'ended' ? 'Game over' : 'Table full')
    : `${openSeats} of ${info.seats.length} ${info.seats.length === 1 ? 'seat' : 'seats'} open`;

  return (
    <section className="dock" data-testid="arrival" aria-labelledby="arrive-title">
      <h1 id="arrive-title" className="dock-title">{arrivalTitle(info)}</h1>
      <p className="dock-status" data-testid={full ? 'table-full' : 'open-seats'}>{status}</p>
      <ChangedOptions changed={info?.changedOptions} />
      {info?.revoked ? (
        <p className="msg" data-testid="message" role="alert">This game version was withdrawn: {info.revoked}</p>
      ) : capped && error ? (
        <RecoveryPanel error={error} linkToken={info?.linkToken} onWatch={onWatch} audience="player" />
      ) : looking ? (
        <div className="dock-form" data-testid="looking-for-seat" aria-busy={!looking.failed}>
          {looking.failed && (
            <>
              <p className="msg" data-testid="message" role="alert">Your account can’t be reached</p>
              <button type="button" className="primary" onClick={looking.again}>Try again</button>
              <button type="button" className="quiet" data-testid="play-as-other" onClick={() => (seating.playAsGuest(), looking.asGuest())}>Play as guest</button>
            </>
          )}
        </div>
      ) : full ? (
        <div className="dock-form">
          <button type="button" className="primary" data-testid="watch-live" onClick={onWatch}>Watch</button>
          {openTableId && <a className="btn secondary" data-testid="join-open-table" href={`/t/${encodeURIComponent(openTableId)}`}>Join another table</a>}
          {info?.linkToken && <a className="btn secondary" data-testid="start-new-table" href={`/g/${info.linkToken}`}>Start a new table</a>}
        </div>
      ) : (
        <form className="dock-form" onSubmit={onSubmit('join')}>
          {seating.field('Your name', { ref: nameRef })}
          <button className="primary" data-testid="join" aria-busy={busy === 'join' || undefined} disabled={busy !== null}>
            {busy === 'join' ? 'Sitting down…' : 'Take a seat'}
          </button>
          {seating.other}
          <button type="button" className="quiet" data-testid="watch-live" onClick={onWatch}>Watch</button>
        </form>
      )}
      {error && !capped && <p className="msg" data-testid="message" role="alert">{error.error}</p>}
      {error?.code === 'TABLE_UNAVAILABLE' && error.openTableId && <a className="btn secondary" data-testid="join-open-table" href={`/t/${encodeURIComponent(error.openTableId)}`}>Join another table</a>}
      <details className="dock-recover">
        <summary>Have a recovery code?</summary>
        <form className="dock-form" onSubmit={onSubmit('reclaim')}>
          <label htmlFor="recovery-code">Recovery code</label>
          <input id="recovery-code" name="code" placeholder="H4W-92K" autoComplete="off" autoCapitalize="characters" maxLength={12} required />
          <button className="secondary" data-testid="reclaim-code" aria-busy={busy === 'reclaim' || undefined} disabled={busy !== null}>
            {busy === 'reclaim' ? 'Restoring seat…' : 'Restore seat'}
          </button>
        </form>
      </details>
    </section>
  );
}
