// The Board Game Commons platform shell (PRD §9): join, game landing, Your-turn queue, settings. Pages are full loads;
// the only client state worth keeping across them is the seat tokens in store.ts. Published as
// @boardgamecommons/shell (ticket 62): a host mounts <Shell />; the Reference host's own page is main.tsx.
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { applySettings, type Frame, type Platform, type ServerMessage, type Settings } from '@boardgamecommons/core';
import { api, lastNickname, saveSeat, saveSettings, seats, setApiBase, settings, startTable, wsUrl } from './store.ts';
import { TURN_TIMER_PRESETS, computeSkewMs, formatCountdown, isLowTime, remainingTurnMs } from './turn-clock.ts';
import { Dashboard } from './dashboard.tsx';
import { SharedBallot } from './shared-ballot.tsx';
import { Invite, Table } from './table.tsx';

/** Detect host OS family once for HUD chrome material tokens (ADR 0007). Never branch game layouts on this. */
function detectPlatform(): Platform {
  const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
  const raw = (nav.userAgentData?.platform || navigator.platform || navigator.userAgent || '').toLowerCase();
  const ua = (navigator.userAgent || '').toLowerCase();
  if (/iphone|ipad|ipod/.test(ua) || (raw.includes('mac') && navigator.maxTouchPoints > 1)) return 'ios';
  if (raw.includes('mac') || ua.includes('mac os')) return 'macos';
  if (raw.includes('win') || ua.includes('windows')) return 'windows';
  if (raw.includes('android') || ua.includes('android')) return 'android';
  return 'other';
}

document.documentElement.dataset.platform = detectPlatform();

const SITE_TITLE = 'Board Game Commons';

/** Formats a shell document title as `<Page Topic> · Board Game Commons`, matching the Platform's `shellHead` titles. */
export function formatShellTitle(pageTitle?: string): string {
  const trimmed = pageTitle?.trim();
  return trimmed ? `${trimmed} · ${SITE_TITLE}` : SITE_TITLE;
}

/** Keeps `document.title` aligned with the active Kit Shell view and async loaded game or table metadata. */
export function useDocumentTitle(title: string) {
  useEffect(() => {
    if (typeof document !== 'undefined') document.title = title;
  }, [title]);
}

function App() {
  const path = location.pathname;
  let m: RegExpMatchArray | null;
  const page = (m = path.match(/^\/t\/([^/]+)/)) ? (new URLSearchParams(location.search).has('shared') ? <SharedTablePage tableId={m[1]} /> : <TablePage tableId={m[1]} />)
    : (m = path.match(/^\/g\/([^/]+)\/dashboard/)) ? <DashboardPage linkToken={m[1]} />
    : (m = path.match(/^\/g\/([^/]+)/)) ? <Landing linkToken={m[1]} />
    : path === '/queue' ? <Queue />
    : <Home />;
  return (
    <>
      <header className="top">
        <a className="brand" href="/queue">Board Game Commons</a>
        {/* A seated table puts its turn banner and actions here, so a table has one bar above the game. */}
        <div id="top-slot" className="slot" />
        <a className="nav" href="/queue">Your turn</a>
        <Settings />
      </header>
      <main>{page}</main>
    </>
  );
}

function Home() {
  useDocumentTitle(formatShellTitle('Play'));
  return (
    <section className="card">
      <h1>Board Game Commons</h1>
      <p>Open a game link or a table invite to play. Tables you have joined on this device wait in your queue.</p>
      <a className="btn primary" href="/queue">Open your queue</a>
    </section>
  );
}

function DashboardPage({ linkToken }: { linkToken: string }) {
  const [gameName, setGameName] = useState<string | null>(null);
  useDocumentTitle(formatShellTitle(gameName ? `${gameName} Playtest Results` : 'Playtest Results'));
  return <Dashboard linkToken={linkToken} onGameName={setGameName} />;
}

function TablePage({ tableId }: { tableId: string }) {
  const [seat, setSeat] = useState(() => seats()[tableId]);
  const [gameName, setGameName] = useState<string | null>(null);
  const shortId = tableId.slice(0, 6);
  useDocumentTitle(formatShellTitle(gameName ? `${gameName} — Table ${shortId}` : `Table ${shortId}`));
  return seat ? <Table tableId={tableId} token={seat.token} nickname={seat.nickname} onGameName={setGameName} /> : <Join tableId={tableId} onSeated={setSeat} />;
}

function NicknameField({ value, onChange }: { value: string; onChange(v: string): void }) {
  return (
    <>
      <label htmlFor="nickname">Nickname</label>
      <input id="nickname" name="nickname" autoComplete="nickname" maxLength={40} required value={value} onChange={(e) => onChange(e.target.value)} />
    </>
  );
}

type LocalSeat = { token: string; nickname: string; id?: string };

function Join({ tableId, onSeated, shared = false }: { tableId: string; onSeated(s: LocalSeat): void; shared?: boolean }) {
  const [nickname, setNickname] = useState(() => shared ? '' : lastNickname());
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    const r = await api('POST', `/tables/${tableId}/join`, { nickname: nickname.trim() });
    setBusy(false);
    if (r.error) setError(r.error);
    else onSeated(shared ? { token: r.token, nickname: nickname.trim(), id: r.seat } : saveSeat(tableId, r.token, nickname.trim()));
  };
  return (
    <div className="join">
      <section className="card">
        <h1>Join this table</h1>
        <p>Pick a nickname. No account needed.</p>
        <form onSubmit={submit} className="form">
          <NicknameField value={nickname} onChange={setNickname} />
          <button className="primary" data-testid="join" aria-busy={busy || undefined} disabled={busy}>
            {busy ? 'Taking seat…' : 'Take a seat'}
          </button>
        </form>
        {error && <p className="msg" data-testid="message" role="alert">{error}</p>}
      </section>
      {!shared && <Invite tableId={tableId} />}
    </div>
  );
}

type SharedMode = { kind: 'public' | 'choose' | 'join' } | { kind: 'covered' | 'private'; seat: LocalSeat };

function SharedTablePage({ tableId }: { tableId: string }) {
  const storageKey = `bgc:shared:${tableId}`;
  const [localSeats, setLocalSeats] = useState<LocalSeat[]>(() => {
    try { return JSON.parse(sessionStorage.getItem(storageKey) ?? '[]'); }
    catch { return []; }
  });
  const [mode, setMode] = useState<SharedMode>({ kind: 'public' });
  const [gameName, setGameName] = useState<string | null>(null);
  const shortId = tableId.slice(0, 6);
  useDocumentTitle(formatShellTitle(gameName ? `${gameName} — Table ${shortId}` : `Table ${shortId}`));
  const showPublic = () => setMode({ kind: 'public' });
  const isCover = mode.kind === 'join' || mode.kind === 'choose' || mode.kind === 'covered';
  useEffect(() => {
    document.documentElement.classList.toggle('shared-cover', isCover);
    return () => document.documentElement.classList.remove('shared-cover');
  }, [isCover]);

  if (mode.kind === 'join') {
    return <div className="cover-wrap">
      <Join tableId={tableId} shared onSeated={seat => {
        const all = [...localSeats, seat];
        setLocalSeats(all);
        try { sessionStorage.setItem(storageKey, JSON.stringify(all)); } catch {}
        setMode({ kind: 'covered', seat });
      }} />
      <div className="cover-back">
        <button type="button" className="quiet" onClick={showPublic}>Return to public table</button>
      </div>
    </div>;
  }
  if (mode.kind === 'choose') {
    return <div className="cover-wrap">
      <section className="card form cover-card">
        <h1>Who has the device?</h1>
        <p className="cover-hint">Choose your seat before taking the screen, or add a new player on this device.</p>
        {localSeats.map(seat => (
          <button key={seat.token} type="button" className="primary" onClick={() => setMode({ kind: 'covered', seat })}>{seat.nickname}</button>
        ))}
        <button type="button" className={localSeats.length > 0 ? 'secondary' : 'primary'} onClick={() => setMode({ kind: 'join' })}>Add a seat on this device</button>
        <button type="button" className="quiet" onClick={showPublic}>Return to public table</button>
      </section>
    </div>;
  }
  if (mode.kind === 'covered') {
    return <div className="cover-wrap">
      <section className="card form cover-card cover-handoff">
        <div className="cover-badge" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 3l7 3v5c0 4.5-3 8.2-7 9.5C8 19.2 5 15.5 5 11V6l7-3z" />
            <path d="M9.5 12l2 2 3.5-4" />
          </svg>
          <span>Private handoff</span>
        </div>
        <h1>Pass to {mode.seat.nickname}</h1>
        <p className="cover-hint">Hand over the device before opening the private seat.</p>
        <button type="button" className="primary" autoFocus onClick={() => setMode({ kind: 'private', seat: mode.seat })}>Open my seat</button>
        <button type="button" className="quiet" onClick={showPublic}>Return to public table</button>
      </section>
    </div>;
  }

  const current = mode.kind === 'private' ? mode.seat : null;
  return <Table
    key={current?.token ?? 'public'} tableId={tableId} token={current?.token ?? null}
    nickname={current?.nickname ?? ''} shared onGameName={setGameName}
    sharedAction={frame => current ? (
      <button type="button" className="secondary" onClick={showPublic}>Seal &amp; show public table</button>
    ) : (
      <>
        <button type="button" className="secondary" onClick={() => setMode({ kind: 'choose' })}>Choose private seat</button>
        {frame?.tableBallot && <SharedBallot key={frame.tableBallot.key} tableId={tableId} frame={frame} seats={localSeats} />}
      </>
    )}
  />;
}

function Landing({ linkToken }: { linkToken: string }) {
  const [nickname, setNickname] = useState(lastNickname);
  const [game, setGame] = useState<{ name: string; minSeats: number; maxSeats: number } | null>(null);
  const [players, setPlayers] = useState(0);
  const [turnTimer, setTurnTimer] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useDocumentTitle(formatShellTitle(game ? `Start a Table of ${game.name}` : 'Start a Table'));
  useEffect(() => {
    api('GET', `/links/${linkToken}`).then((r: any) => {
      if (r && typeof r.minSeats === 'number') (setGame(r), setPlayers(r.minSeats));
      else setError(r?.error ?? 'That private link does not exist.');
    });
  }, [linkToken]);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    const turnSeconds = turnTimer ? Number(turnTimer) : undefined;
    const r = await startTable(linkToken, players, Array.from({ length: players - 1 }, (_, i) => i + 1), nickname.trim(), turnSeconds);
    if ('tableId' in r) return location.assign(`/t/${r.tableId}`);
    setBusy(false);
    setError(r.error);
  };
  return (
    <section className="card">
      <h1>{game ? `Start a table of ${game.name}` : 'Start a table'}</h1>
      <p>Bots fill the other seats, and you can invite people from the table.</p>
      <form onSubmit={submit} className="form">
        <NicknameField value={nickname} onChange={setNickname} />
        <label htmlFor="players">Players</label>
        <select id="players" value={players} onChange={(e) => setPlayers(Number(e.target.value))}>
          {game && Array.from({ length: game.maxSeats - game.minSeats + 1 }, (_, i) => game.minSeats + i).map((n) => <option key={n} value={n}>{n}</option>)}
        </select>
        <label htmlFor="turn-timer">Turn timer</label>
        <select id="turn-timer" data-testid="turn-timer" value={turnTimer} onChange={(e) => setTurnTimer(e.target.value)}>
          {TURN_TIMER_PRESETS.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
        </select>
        <button className="primary" aria-busy={busy || undefined} disabled={busy || !game}>
          {busy ? 'Starting table…' : 'Start table'}
        </button>
      </form>
      {error && <p className="msg" data-testid="message" role="alert">{error}</p>}
    </section>
  );
}

type Item = { tableId: string; yourTurn: boolean; game: string; status: string; rank: number; turnDeadlineMs?: number; skewMs?: number };

/** One look at a table: open its socket, read the first frame, close. */
function peek(tableId: string, token: string): Promise<Item> {
  return new Promise((done) => {
    const ws = new WebSocket(wsUrl(tableId, token));
    let finished = false;
    const finish = (item: Omit<Item, 'tableId'>) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      ws.close();
      done({ tableId, ...item });
    };
    const unknown = { yourTurn: false, game: 'Table', status: 'Could not reach this table', rank: 3 };
    const timer = setTimeout(() => finish(unknown), 10_000);
    ws.onclose = () => finish(unknown);
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data) as ServerMessage;
      if (m.t === 'revoked') return finish({ ...unknown, status: 'Withdrawn by its creator' });
      if (m.t !== 'frame') return;
      const f: Frame = m.frame;
      const game = f.version.split('@')[0];
      const yours = !f.outcome && f.seat !== null && f.activeSeats.includes(f.seat);
      const hasTimer = !f.outcome && typeof f.turnDeadlineMs === 'number';
      finish({
        yourTurn: yours,
        game,
        status: f.outcome ? 'Finished' : yours ? 'Your turn' : 'Waiting for others',
        rank: yours ? 0 : f.outcome ? 2 : 1,
        ...(hasTimer ? { turnDeadlineMs: f.turnDeadlineMs, skewMs: computeSkewMs(f.serverNowMs) } : {}),
      });
    };
  });
}

function Queue() {
  useDocumentTitle(formatShellTitle('Your Turn'));
  const [items, setItems] = useState<Item[] | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    Promise.all(Object.entries(seats()).map(([id, s]) => peek(id, s.token))).then((all) =>
      setItems(all.sort((a, b) => a.rank - b.rank || (a.turnDeadlineMs ?? Infinity) - (b.turnDeadlineMs ?? Infinity))),
    );
  }, []);
  const hasTimed = Boolean(items?.some((i) => typeof i.turnDeadlineMs === 'number'));
  useEffect(() => {
    if (!hasTimed) return;
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, [hasTimed]);
  const waiting = items?.filter((i) => i.yourTurn).length ?? 0;
  return (
    <section className="card">
      <h1>Your turn</h1>
      {!items ? <p>Checking your tables…</p>
        : !items.length ? <p>You have no tables on this device yet. Open a game link or an invite to join one.</p>
        : <p>{waiting ? `${waiting} ${waiting === 1 ? 'table waits' : 'tables wait'} on you.` : 'Nothing waits on you right now.'}</p>}
      <ul className="queue">
        {items?.map((i) => {
          const rem = typeof i.turnDeadlineMs === 'number' ? remainingTurnMs(i.turnDeadlineMs, nowMs, i.skewMs ?? 0) : null;
          const low = rem !== null && isLowTime(rem);
          const timeText = rem !== null ? formatCountdown(rem) : null;
          return (
            <li key={i.tableId}>
              <a href={`/t/${i.tableId}`} data-testid="queue-item" data-table-id={i.tableId} data-your-turn={String(i.yourTurn)} className={i.yourTurn ? 'mine' : ''}>
                <span className="game">{i.game}</span>
                <span>Table {i.tableId.slice(0, 6)}</span>
                <span className="status">{i.status}</span>
                {timeText !== null && (
                  <span
                    className={`queue-timer${low ? ' low' : ''}`}
                    data-testid="queue-timer"
                    data-low={low || undefined}
                    aria-label={`${low ? 'Low time remaining' : 'Time remaining'}: ${timeText}`}
                  >
                    <svg className="timer-icon" viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <circle cx="8" cy="8" r="6" />
                      <path d="M8 4.75V8l2.25 1.5" />
                    </svg>
                    <span>{timeText}</span>
                  </span>
                )}
              </a>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

// AccessibilitySettingsHub, minimal (PRD §9, T-8): text size, animation speed, contrast and turn alerts, kept per device.
function Settings() {
  const [s, setS] = useState(settings);
  const [notifHint, setNotifHint] = useState('');
  const detailsRef = useRef<HTMLDetailsElement>(null);
  const summaryRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const sync = () => setS(settings());
    window.addEventListener('bgc:settings', sync);
    return () => window.removeEventListener('bgc:settings', sync);
  }, []);
  useEffect(() => {
    applySettings(s);
    const cur = settings();
    if (
      cur.text !== s.text ||
      cur.motion !== s.motion ||
      cur.contrast !== s.contrast ||
      Boolean(cur.muted) !== Boolean(s.muted) ||
      cur.turnSound !== s.turnSound ||
      cur.notifications !== s.notifications
    ) {
      saveSettings({
        ...cur,
        text: s.text,
        motion: s.motion,
        contrast: s.contrast,
        muted: Boolean(s.muted),
        turnSound: s.turnSound,
        notifications: s.notifications,
      });
    }
  }, [s]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && detailsRef.current?.open) {
        e.preventDefault();
        detailsRef.current.open = false;
        summaryRef.current?.setAttribute('data-tooltip-suppressed', 'true');
        summaryRef.current?.focus();
      }
    };
    const onDown = (e: PointerEvent) => {
      if (detailsRef.current?.open && !detailsRef.current.contains(e.target as Node)) {
        detailsRef.current.open = false;
      }
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('pointerdown', onDown);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('pointerdown', onDown);
    };
  }, []);
  const clearTooltipSuppression = () => summaryRef.current?.removeAttribute('data-tooltip-suppressed');
  const notifyPanel = () => window.dispatchEvent(new Event('bgc:panel'));
  const turnSoundOn = s.turnSound !== false;
  const notificationsOn = Boolean(s.notifications) && (typeof Notification === 'undefined' || Notification.permission === 'granted');
  const toggleNotifications = async () => {
    setNotifHint('');
    if (notificationsOn) {
      setS((cur) => ({ ...cur, notifications: false }));
      return;
    }
    if (typeof Notification === 'undefined') {
      setNotifHint('Notifications are not supported in this browser.');
      return;
    }
    if (Notification.permission === 'granted') {
      setS((cur) => ({ ...cur, notifications: true }));
      return;
    }
    if (Notification.permission === 'denied') {
      setNotifHint('Notifications are blocked in browser settings.');
      return;
    }
    try {
      const perm = await Notification.requestPermission();
      if (perm === 'granted') setS((cur) => ({ ...cur, notifications: true }));
      else setNotifHint('Browser notification permission was not granted.');
    } catch {
      setNotifHint('Could not request notification permission.');
    }
  };
  return (
    <details ref={detailsRef} className="settings" onToggle={notifyPanel}>
      <summary
        ref={summaryRef}
        className="icon-btn"
        aria-label="Settings"
        data-tooltip="Settings"
        onBlur={clearTooltipSuppression}
        onPointerEnter={clearTooltipSuppression}
      >
        <svg className="icon" viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M3.5 5.5h13M3.5 10h13M3.5 14.5h13" />
          <circle cx="7.5" cy="5.5" r="2" fill="currentColor" />
          <circle cx="13" cy="10" r="2" fill="currentColor" />
          <circle cx="8.5" cy="14.5" r="2" fill="currentColor" />
        </svg>
        <span className="settings-label">Settings</span>
      </summary>
      <div className="settings-body">
        <label>Text size
          <select value={s.text} onChange={(e) => setS({ ...s, text: Number(e.target.value) })}>
            <option value="100">100%</option><option value="150">150%</option><option value="200">200%</option>
          </select>
        </label>
        <label>Animation
          <select value={s.motion} onChange={(e) => setS({ ...s, motion: e.target.value as Settings['motion'] })}>
            <option value="1x">Normal</option><option value="2x">Fast</option><option value="off">Instant</option>
          </select>
        </label>
        <label>Contrast
          <select value={s.contrast ?? 'auto'} onChange={(e) => setS({ ...s, contrast: e.target.value as Settings['contrast'] })}>
            <option value="auto">Automatic</option><option value="more">High contrast</option><option value="standard">Standard</option>
          </select>
        </label>
        <label>Sound
          <select value={s.muted ? 'muted' : 'on'} onChange={(e) => setS({ ...s, muted: e.target.value === 'muted' })}>
            <option value="on">On</option><option value="muted">Muted</option>
          </select>
        </label>
        <hr className="settings-divider" />
        <div className="settings-toggle">
          <div className="settings-toggle-copy">
            <span className="settings-toggle-label" id="setting-turn-sound-label">Turn sound</span>
            <span className="settings-toggle-desc">Short chime on your turn</span>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={turnSoundOn}
            aria-labelledby="setting-turn-sound-label"
            className="toggle-switch"
            data-testid="setting-turn-sound"
            onClick={() => setS((cur) => ({ ...cur, turnSound: !(cur.turnSound !== false) }))}
          >
            <span className="toggle-track" aria-hidden="true">
              <span className="toggle-thumb" />
            </span>
          </button>
        </div>
        <div className="settings-toggle">
          <div className="settings-toggle-copy">
            <span className="settings-toggle-label" id="setting-notifications-label">Browser notifications</span>
            <span className="settings-toggle-desc">Alert when tab is in background</span>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={notificationsOn}
            aria-labelledby="setting-notifications-label"
            className="toggle-switch"
            data-testid="setting-notifications"
            onClick={() => void toggleNotifications()}
          >
            <span className="toggle-track" aria-hidden="true">
              <span className="toggle-thumb" />
            </span>
          </button>
        </div>
        {notifHint && <p className="settings-hint" role="status">{notifHint}</p>}
      </div>
    </details>
  );
}

/** The table shell. `apiBase` is where /api/v1 lives: this origin unless a host names another. data-bgc-shell marks
 * the root that High Contrast always reaches, whatever theme the host sets (ticket 70). */
export function Shell({ apiBase = '' }: { apiBase?: string }) {
  setApiBase(apiBase);
  return (
    <div data-bgc-shell="" style={{ display: 'contents' }}>
      <App />
    </div>
  );
}
