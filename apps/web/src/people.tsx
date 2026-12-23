// What a player can do about another one: mute them at this table, block them, or report a message (boardgamecommons#98).
// Muting stays in this browser and nobody is told. A block is the host's to keep, because it decides who may join.
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { api, blockSeat, blocks, mutedSeats, reportMessage, saveMutedSeats, unblock, type Block } from './store.ts';

export type People = {
  isMuted(seat: string): boolean;
  isBlocked(seat: string): boolean;
  /** Muted or blocked: nothing this seat says or does in chat is shown. */
  isHidden(seat: string): boolean;
  setMuted(seat: string, muted: boolean): void;
  /** False when the host refused; `error` says why. */
  setBlocked(seat: string, blocked: boolean): Promise<boolean>;
  busy: string | null;
  error: string;
};

/** `known` is what the host said of the seats this browser has blocked: `{seat: block id}`. */
export function usePeople(tableId: string, token: string | null, known: Record<string, string> | undefined): People {
  const [muted, setMutedList] = useState<string[]>(() => mutedSeats(tableId));
  // Newer than `known`, which is fetched again only now and then. null: unblocked here.
  const [changed, setChanged] = useState<Record<string, string | null>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    setMutedList(mutedSeats(tableId));
    setChanged({});
    setError('');
  }, [tableId]);
  const blockOf = (seat: string) => (seat in changed ? changed[seat] : known?.[seat]) ?? null;
  return {
    isMuted: (seat) => muted.includes(seat),
    isBlocked: (seat) => blockOf(seat) !== null,
    isHidden: (seat) => muted.includes(seat) || blockOf(seat) !== null,
    setMuted(seat, on) {
      const next = on ? [...new Set([...muted, seat])] : muted.filter((s) => s !== seat);
      setMutedList(next);
      saveMutedSeats(tableId, next);
    },
    async setBlocked(seat, on) {
      const id = blockOf(seat);
      if (!token || on === (id !== null)) return false;
      setBusy(seat);
      setError('');
      const r = on ? await blockSeat(tableId, token, seat) : await unblock(id!);
      setBusy(null);
      if ('error' in r) {
        setError(r.error);
        return false;
      }
      setChanged((was) => ({ ...was, [seat]: on ? r.id : null }));
      return true;
    },
    busy,
    error,
  };
}

/** The button a player's name becomes. What it opens sits in the page below it, so it fits any width and Tab reaches it next. */
export function PersonName({ name, open, controls, testId, onToggle }: { name: string; open: boolean; controls: string; testId: string; onToggle(): void }) {
  return (
    <button type="button" className="quiet person-name" data-testid={testId} aria-expanded={open} aria-controls={open ? controls : undefined} aria-label={`${name}, options`} onClick={onToggle}>
      <span className="person-name-text">{name}</span>
      <svg className="btn-icon" viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d={open ? 'M5 12.5l5-5 5 5' : 'M5 7.5l5 5 5-5'} />
      </svg>
    </button>
  );
}

export function PersonActions({ id, name, seat, people, onHidden, children }: {
  id: string;
  name: string;
  seat: string;
  people: People;
  /** Called once this player has been muted or blocked. */
  onHidden?(what: 'muted' | 'blocked'): void;
  children?: ReactNode;
}) {
  const muted = people.isMuted(seat);
  const blocked = people.isBlocked(seat);
  return (
    <div id={id} className="person-actions" role="group" aria-label={name} data-testid="person-actions">
      {!blocked && (
        <button type="button" className="secondary" data-testid="mute-player" onClick={() => {
          people.setMuted(seat, !muted);
          if (!muted) onHidden?.('muted');
        }}>
          {muted ? 'Unmute' : 'Mute'}
        </button>
      )}
      <button type="button" className="secondary" data-testid="block-player" disabled={people.busy === seat} onClick={() => {
        void people.setBlocked(seat, !blocked).then((done) => {
          if (done && !blocked) onHidden?.('blocked');
        });
      }}>
        {blocked ? 'Unblock' : 'Block'}
      </button>
      {children}
    </div>
  );
}

export function ReportButton({ tableId, token, messageId }: { tableId: string; token: string; messageId: string }) {
  const [state, setState] = useState<'open' | 'busy' | 'sent'>('open');
  const [error, setError] = useState('');
  const report = async () => {
    setState('busy');
    const r = await reportMessage(tableId, token, messageId);
    setError(r.error ?? '');
    setState(r.error ? 'open' : 'sent');
  };
  return (
    <>
      <button type="button" className="secondary" data-testid="report-message" aria-disabled={state !== 'open'} onClick={() => { if (state === 'open') void report(); }}>
        <span role="status">{state === 'sent' ? 'Reported' : 'Report'}</span>
      </button>
      {error && <p className="msg" role="alert">{error}</p>}
    </>
  );
}

export function Switch({ id, label, on, busy, onChange }: { id: string; label: string; on: boolean; busy?: boolean; onChange(on: boolean): void }) {
  return (
    <div className="settings-toggle">
      <span className="settings-toggle-label" id={`${id}-label`}>{label}</span>
      <button type="button" role="switch" aria-checked={on} aria-labelledby={`${id}-label`} disabled={busy} className="toggle-switch" data-testid={id} onClick={() => onChange(!on)}>
        <span className="toggle-track" aria-hidden="true"><span className="toggle-thumb" /></span>
      </button>
    </div>
  );
}

/** For the table's host. The room tells every seat about a change, this one included, so nothing is kept here. */
export function ChatSwitches({ tableId, token, settings }: { tableId: string; token: string; settings: { filter: boolean; filterLocked: boolean; reactionsOnly: boolean } }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const change = async (body: { filter?: boolean; reactionsOnly?: boolean }) => {
    setBusy(true);
    const r = await api('POST', `/tables/${tableId}/chat-settings`, { token, ...body });
    setBusy(false);
    setError(r.error ?? '');
  };
  return (
    <div id="chat-switches" className="chat-switches">
      <Switch id="chat-reactions-only" label="Reactions only" on={settings.reactionsOnly} busy={busy} onChange={(reactionsOnly) => void change({ reactionsOnly })} />
      {!settings.filterLocked && <Switch id="chat-filter" label="Word filter" on={settings.filter} busy={busy} onChange={(filter) => void change({ filter })} />}
      {error && <p className="msg" role="alert">{error}</p>}
    </div>
  );
}

/** Everyone this browser has blocked, for undoing it once the table is gone. Nothing until there is someone. */
export function BlockedPlayers({ open }: { open: boolean }) {
  const [list, setList] = useState<Block[]>([]);
  const [error, setError] = useState('');
  const load = useCallback(async () => setList(await blocks()), []);
  useEffect(() => {
    if (open) void load();
  }, [open, load]);
  if (!list.length) return null;
  return (
    <section className="blocked-players" aria-labelledby="blocked-players-label" data-testid="blocked-players">
      <h2 id="blocked-players-label" className="settings-toggle-label">Blocked players</h2>
      <ul>
        {list.map((b) => (
          <li key={b.id}>
            <span>{b.nickname}</span>
            <button type="button" className="quiet" aria-label={`Unblock ${b.nickname}`} onClick={(e) => {
              e.currentTarget.closest('details')?.querySelector('summary')?.focus(); // this button is about to go
              void unblock(b.id).then((r) => {
                setError('error' in r ? r.error : '');
                return load();
              });
            }}>Unblock</button>
          </li>
        ))}
      </ul>
      {error && <p className="msg" role="alert">{error}</p>}
    </section>
  );
}
