// The Board Game Commons platform shell (PRD §9): join, game landing, Your-turn queue, settings. Pages are full loads;
// the only client state worth keeping across them is the seat tokens in store.ts. Published as
// @boardgamecommons/shell (ticket 62): a host mounts <Shell />; the Reference host's own page is main.tsx.
import { useCallback, useEffect, useRef, useState, type CSSProperties, type FormEvent, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { applySettings, SEAT_SHAPES, type Frame, type Platform, type ServerMessage, type Settings } from '@boardgamecommons/core';
import { api, apiUrl, clearHotSeats, lastNickname, loadHotSeats, removeSeat, saveHotSeats, saveSeat, saveSettings, seats, setApiBase, settings, startTable, testerId, updateSeatMeta, wsUrl, type ApiError, type LocalSeat } from './store.ts';
import { TURN_TIMER_PRESETS, computeSkewMs, formatCountdown, isLowTime, remainingTurnMs } from './turn-clock.ts';
import { Dashboard } from './dashboard.tsx';
import { RecoveryPanel } from './recovery.tsx';
import { SHELL_RULEBOOKS, rulebookFor, type RuleSectionId } from './rules.ts';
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
  const [helpOpen, setHelpOpen] = useState(false);
  let m: RegExpMatchArray | null;
  const page = (m = path.match(/^\/t\/([^/]+)/)) ? (new URLSearchParams(location.search).has('shared') ? <SharedTablePage tableId={m[1]} /> : <TablePage tableId={m[1]} />)
    : (m = path.match(/^\/g\/([^/]+)\/dashboard/)) ? <DashboardPage linkToken={m[1]} />
    : (m = path.match(/^\/g\/([^/]+)/)) ? <Landing linkToken={m[1]} />
    : path === '/queue' ? <Queue />
    : <Home />;
  const openHelp = () => {
    const detail = { tab: 'rules' as const, handled: false };
    window.dispatchEvent(new CustomEvent('bgc:open-help', { detail }));
    if (!detail.handled) setHelpOpen(true);
  };
  return (
    <>
      <header className="top">
        <a className="brand" href="/queue">Board Game Commons</a>
        {/* A seated table puts its turn banner and actions here, so a table has one bar above the game. */}
        <div id="top-slot" className="slot" />
        <a className="nav" href="/queue">Your turn</a>
        <button type="button" className="nav help-nav" data-testid="shell-help" onClick={openHelp}>Help</button>
        <Settings />
      </header>
      <main>{page}</main>
      <HelpDialog open={helpOpen} onClose={() => setHelpOpen(false)} />
    </>
  );
}

function HelpDialog({ open, onClose }: { open: boolean; onClose(): void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [gameId, setGameId] = useState('harbour-watch');
  const [section, setSection] = useState<RuleSectionId>('overview');
  const rulebook = rulebookFor(gameId);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      d.showModal();
      window.dispatchEvent(new Event('bgc:panel'));
    } else if (!open && d.open) {
      d.close();
      window.dispatchEvent(new Event('bgc:panel'));
    }
  }, [open]);

  if (!open) return <dialog ref={ref} className="ballot-dialog help-dialog" onClose={onClose} />;
  return (
    <dialog ref={ref} className="ballot-dialog help-dialog" aria-labelledby="help-dialog-title" onClose={onClose}>
      <div className="ballot-head">
        <h2 id="help-dialog-title">Rules &amp; Bug Reports</h2>
        <button type="button" className="secondary ballot-close" onClick={onClose}>Close</button>
      </div>
      <div className="help-body">
        <p className="ballot-intro">
          Read game rules here, or open the <strong>Table</strong> drawer during any live match to read rules and send a mid-game bug report with your move sequence attached.
        </p>
        <label htmlFor="help-game-select">Game rulebook</label>
        <select
          id="help-game-select"
          value={gameId}
          onChange={(e) => {
            setGameId(e.target.value);
            setSection('overview');
          }}
        >
          {Object.values(SHELL_RULEBOOKS).map((rb) => (
            <option key={rb.gameId} value={rb.gameId}>{rb.title} ({rb.seats})</option>
          ))}
        </select>
        <nav className="rule-pills" aria-label="Rulebook sections">
          {rulebook.sections.map((sec) => (
            <button
              key={sec.id}
              type="button"
              className={section === sec.id ? 'rule-pill active' : 'rule-pill'}
              aria-pressed={section === sec.id}
              onClick={() => setSection(sec.id)}
            >
              {sec.label}
            </button>
          ))}
        </nav>
        {rulebook.sections.filter((s) => s.id === section).map((sec) => (
          <article key={sec.id} className="card rule-card">
            <div className="rule-card-head">
              <h3>{sec.label}</h3>
              {sec.badge && <span className="rule-badge">{sec.badge}</span>}
            </div>
            <p>{sec.summary}</p>
            {sec.steps && (
              <ol className="rule-steps">
                {sec.steps.map((step) => <li key={step}>{step}</li>)}
              </ol>
            )}
            {sec.bullets && (
              <ul className="rule-bullets">
                {sec.bullets.map((b, i) => (
                  <li key={i}>{b.term && <strong>{b.term}: </strong>}{b.text}</li>
                ))}
              </ul>
            )}
            {sec.footnote && <p className="rule-footnote">{sec.footnote}</p>}
          </article>
        ))}
      </div>
    </dialog>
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
  const [reclaimToken] = useState(() => {
    const params = new URLSearchParams(location.search);
    const t = params.get('seat');
    if (t) {
      params.delete('seat');
      const next = `${location.pathname}${params.toString() ? `?${params.toString()}` : ''}${location.hash}`;
      try {
        history.replaceState(null, '', next);
      } catch {}
    }
    return t;
  });
  const [seat, setSeat] = useState(() => (reclaimToken ? undefined : seats()[tableId]));
  const [watching, setWatching] = useState(() => {
    const p = new URLSearchParams(location.search).get('watch');
    return p === '1' || p === 'true';
  });
  const [reclaiming, setReclaiming] = useState(Boolean(reclaimToken));
  const [reclaimError, setReclaimError] = useState('');
  const [gameName, setGameName] = useState<string | null>(null);
  const shortId = tableId.slice(0, 6);
  useDocumentTitle(formatShellTitle(gameName ? `${gameName} — Table ${shortId}` : `Table ${shortId}`));

  useEffect(() => {
    if (!reclaimToken) return;
    let cancelled = false;
    api('POST', `/tables/${tableId}/reclaim`, { token: reclaimToken }).then((r) => {
      if (cancelled) return;
      setReclaiming(false);
      if (r.error) {
        setReclaimError(r.error);
        setSeat(seats()[tableId]);
      } else {
        setSeat(saveSeat(tableId, r.token, r.nickname));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [tableId, reclaimToken]);

  if (reclaiming) {
    return (
      <section className="card" data-testid="reclaiming-seat">
        <h1>Restoring your seat</h1>
        <p>Exchanging your one-time recovery link…</p>
      </section>
    );
  }
  if (seat) return <Table tableId={tableId} token={seat.token} nickname={seat.nickname} onGameName={setGameName} />;
  if (watching) return <Table tableId={tableId} token={null} nickname="" onTakeSeat={() => setWatching(false)} onGameName={setGameName} />;
  return <Join tableId={tableId} onSeated={setSeat} onWatch={() => setWatching(true)} initialError={reclaimError} />;
}

function NicknameField({ value, onChange }: { value: string; onChange(v: string): void }) {
  return (
    <>
      <label htmlFor="nickname">Nickname</label>
      <input id="nickname" name="nickname" autoComplete="nickname" maxLength={40} required value={value} onChange={(e) => onChange(e.target.value)} />
    </>
  );
}

type TableSummary = { linkToken?: string; seats: { seat: string; bot: boolean; nickname: string | null }[] };

function Join({ tableId, onSeated, onWatch, shared = false, initialError = '' }: { tableId: string; onSeated(s: LocalSeat): void; onWatch?: () => void; shared?: boolean; initialError?: string }) {
  const [nickname, setNickname] = useState(() => shared ? '' : lastNickname());
  const [tableInfo, setTableInfo] = useState<TableSummary | null>(null);
  const [error, setError] = useState(initialError);
  const [joinError, setJoinError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);
  const [showRecover, setShowRecover] = useState(false);
  const [code, setCode] = useState('');
  const [recoverBusy, setRecoverBusy] = useState(false);
  const [full, setFull] = useState(false);

  useEffect(() => {
    let stopped = false;
    void api('GET', `/tables/${tableId}`).then((r: any) => {
      if (stopped) return;
      if (r?.error) setError(r.error);
      else if (r?.revoked) setError(`This game version was withdrawn: ${r.revoked}`);
      else if (r && Array.isArray(r.seats)) {
        setTableInfo(r);
        const open = r.seats.filter((x: { bot: boolean; nickname: string | null }) => !x.bot && x.nickname === null).length;
        setFull(open === 0);
      }
    });
    return () => { stopped = true; };
  }, [tableId]);

  const openSeats = tableInfo ? tableInfo.seats.filter((s) => !s.bot && s.nickname === null).length : null;
  const isFull = full || openSeats === 0;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    setJoinError(null);
    const r = await api('POST', `/tables/${tableId}/join`, { nickname: nickname.trim(), testerId: testerId() });
    setBusy(false);
    if (r.error) {
      setError(r.error);
      setJoinError(r);
      if (r.status === 409) setFull(true);
      const latest = await api('GET', `/tables/${tableId}`);
      if (latest && Array.isArray(latest.seats)) {
        setTableInfo(latest);
        const open = latest.seats.filter((x: { bot: boolean; nickname: string | null }) => !x.bot && x.nickname === null).length;
        if (open === 0) setFull(true);
      }
    } else {
      onSeated(shared ? { token: r.token, nickname: nickname.trim(), id: r.seat } : saveSeat(tableId, r.token, nickname.trim(), r.gameName));
    }
  };
  const submitCode = async (e: FormEvent) => {
    e.preventDefault();
    if (!code.trim()) return;
    setRecoverBusy(true);
    setError('');
    setJoinError(null);
    const r = await api('POST', `/tables/${tableId}/reclaim`, { code: code.trim() });
    setRecoverBusy(false);
    if (r.error) setError(r.error);
    else onSeated(shared ? { token: r.token, nickname: r.nickname, id: r.seat } : saveSeat(tableId, r.token, r.nickname));
  };
  return (
    <div className="join">
      <section className="card">
        <h1>{isFull ? 'Table full' : 'Join this table'}</h1>
        {isFull ? (
          <>
            <p data-testid="table-full">
              {onWatch ? 'All seats at this table are taken. You can still watch the match live.' : 'All seats at this table are taken.'}
            </p>
            {(onWatch || !shared) && (
              <div className="join-actions">
                {onWatch && (
                  <button type="button" className="primary" data-testid="watch-live" onClick={onWatch}>
                    Watch live
                  </button>
                )}
                {!shared && tableInfo?.linkToken && (
                  <a className={onWatch ? 'btn secondary' : 'btn primary'} href={`/g/${tableInfo.linkToken}`}>
                    Start a new table
                  </a>
                )}
                {!shared && <a className="btn secondary" href="/queue">Back to your queue</a>}
              </div>
            )}
          </>
        ) : (
          <>
            <p>Pick a nickname. No account needed.</p>
            <form onSubmit={submit} className="form">
              <NicknameField value={nickname} onChange={setNickname} />
              <div className="join-actions">
                <button className="primary" data-testid="join" aria-busy={busy || undefined} disabled={busy}>
                  {busy ? 'Taking seat…' : 'Take a seat'}
                </button>
                {onWatch && (
                  <button type="button" className="secondary" data-testid="watch-live" onClick={onWatch}>
                    Watch live
                  </button>
                )}
              </div>
            </form>
          </>
        )}
        {!shared && (
          <div className="recover-toggle">
            <button type="button" className="quiet" onClick={() => setShowRecover((v) => !v)} aria-expanded={showRecover}>
              {showRecover ? 'Hide recovery code' : 'Already seated? Enter a recovery code'}
            </button>
            {showRecover && (
              <form onSubmit={submitCode} className="form recover-form">
                <label htmlFor="recovery-code">6-character recovery code</label>
                <input
                  id="recovery-code"
                  name="code"
                  placeholder="e.g. H4W-92K"
                  maxLength={12}
                  autoCapitalize="characters"
                  required
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                />
                <button className="secondary" data-testid="reclaim-code" aria-busy={recoverBusy || undefined} disabled={recoverBusy}>
                  {recoverBusy ? 'Restoring seat…' : 'Restore my seat'}
                </button>
              </form>
            )}
          </div>
        )}
        {joinError ? <RecoveryPanel error={joinError} /> : error && <p className="msg" data-testid="message" role="alert">{error}</p>}
      </section>
      {!shared && !isFull && openSeats !== null && openSeats > 0 && <Invite tableId={tableId} info={tableInfo} />}
    </div>
  );
}

type SharedMode = { kind: 'public' | 'choose' | 'join' } | { kind: 'covered' | 'private'; seat: LocalSeat };

function SharedTablePage({ tableId }: { tableId: string }) {
  const initial = loadHotSeats(tableId);
  const [localSeats, setLocalSeats] = useState<LocalSeat[]>(initial.seats);
  const [persistSeats, setPersistSeats] = useState<boolean>(initial.persisted);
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

  useEffect(() => {
    if (localSeats.length === 0 || persistSeats) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [localSeats.length, persistSeats]);

  const togglePersist = (next: boolean) => {
    const savedToLocal = saveHotSeats(tableId, localSeats, next);
    setPersistSeats(savedToLocal);
  };

  if (mode.kind === 'join') {
    return <div className="cover-wrap">
      <Join tableId={tableId} shared onSeated={seat => {
        const all = [...localSeats, seat];
        setLocalSeats(all);
        const savedToLocal = saveHotSeats(tableId, all, persistSeats);
        setPersistSeats(savedToLocal);
        setMode({ kind: 'covered', seat });
      }} />
      <label className="hotseat-persist">
        <input
          type="checkbox"
          checked={persistSeats}
          onChange={(e) => togglePersist(e.target.checked)}
        />
        <span>Keep hot-seat tokens on this device for this match (survives closing this tab)</span>
      </label>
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
        {localSeats.length > 0 && (
          <div className="hotseat-storage">
            <label className="hotseat-persist">
              <input
                type="checkbox"
                checked={persistSeats}
                onChange={(e) => togglePersist(e.target.checked)}
              />
              <span>Keep seats on this device for this match</span>
            </label>
            {!persistSeats && (
              <p className="cover-hint" role="status">
                Closing this tab will discard these local seats unless kept on this device.
              </p>
            )}
            <button
              type="button"
              className="quiet"
              onClick={() => {
                if (!window.confirm('Discard all local seats saved for this shared table?')) return;
                clearHotSeats(tableId);
                setLocalSeats([]);
                setPersistSeats(false);
              }}
            >
              Clear local seats
            </button>
          </div>
        )}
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
    rematchToken={current?.token ?? localSeats[0]?.token ?? null}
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
  const [mode, setMode] = useState<'friends' | 'solo'>('friends');
  const [botSeats, setBotSeats] = useState<number[]>([]);
  const [turnTimer, setTurnTimer] = useState('');
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);

  useDocumentTitle(formatShellTitle(game ? `Start a Table of ${game.name}` : 'Start a Table'));
  useEffect(() => {
    api('GET', `/links/${linkToken}`).then((r: any) => {
      if (r && typeof r.minSeats === 'number') {
        setGame(r);
        setPlayers(r.minSeats);
        setMode('friends');
        setBotSeats([]);
      } else {
        setError(r?.error ? r : { error: 'That private link does not exist.', status: 404 });
      }
    });
  }, [linkToken]);

  const allOtherSeats = (count: number) => Array.from({ length: Math.max(0, count - 1) }, (_, i) => i + 1);

  const selectMode = (next: 'friends' | 'solo') => {
    setMode(next);
    setBotSeats(next === 'solo' ? allOtherSeats(players) : []);
  };

  const changePlayers = (nextPlayers: number) => {
    setPlayers(nextPlayers);
    if (mode === 'solo') setBotSeats(allOtherSeats(nextPlayers));
    else setBotSeats((prev) => prev.filter((i) => i >= 1 && i < nextPlayers));
  };

  const setSeatRole = (seatIndex: number, role: 'open' | 'bot') => {
    setBotSeats((prev) => {
      const nextSet = new Set(prev.filter((i) => i >= 1 && i < players));
      if (role === 'bot') nextSet.add(seatIndex);
      else nextSet.delete(seatIndex);
      const next = [...nextSet].sort((a, b) => a - b);
      setMode(players > 1 && next.length === players - 1 ? 'solo' : 'friends');
      return next;
    });
  };

  const activeBots = botSeats.filter((i) => i >= 1 && i < players).sort((a, b) => a - b);
  const openCount = Math.max(0, players - 1 - activeBots.length);
  const helperText = !game
    ? (error ? 'Choose a valid game link to start a table.' : 'Loading game details…')
    : players <= 1
      ? 'Start a solo table.'
      : mode === 'solo'
        ? 'Bots fill the other seats for a solo game.'
        : activeBots.length === 0
          ? 'Leave seats open to invite friends from the table, or switch any seat to a bot.'
          : `${openCount === 1 ? '1 open seat' : `${openCount} open seats`} for invited friends and ${activeBots.length === 1 ? '1 bot' : `${activeBots.length} bots`}.`;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const turnSeconds = turnTimer ? Number(turnTimer) : undefined;
    const r = await startTable(linkToken, players, activeBots, nickname.trim(), turnSeconds);
    if ('tableId' in r) return location.assign(`/t/${r.tableId}`);
    setBusy(false);
    setError(r);
  };

  const hostLabel = `${nickname.trim() || 'You'} (Host)`;

  return (
    <section className="card landing-card">
      <h1>{game ? `Start a table of ${game.name}` : 'Start a table'}</h1>
      <p className="landing-helper" data-testid="landing-helper">{helperText}</p>
      <form onSubmit={submit} className="form">
        <NicknameField value={nickname} onChange={setNickname} />
        <label htmlFor="players">Players</label>
        <select id="players" value={players} onChange={(e) => changePlayers(Number(e.target.value))}>
          {game && Array.from({ length: game.maxSeats - game.minSeats + 1 }, (_, i) => game.minSeats + i).map((n) => <option key={n} value={n}>{n}</option>)}
        </select>
        <label htmlFor="turn-timer">Turn timer</label>
        <select id="turn-timer" data-testid="turn-timer" value={turnTimer} onChange={(e) => setTurnTimer(e.target.value)}>
          {TURN_TIMER_PRESETS.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
        </select>
        {players > 1 && (
          <>
            <div className="field-group">
              <span className="field-label" id="table-mode-label">Table mode</span>
              <div className="mode-toggle" role="group" aria-labelledby="table-mode-label">
                <button
                  type="button"
                  data-testid="mode-friends"
                  aria-pressed={mode === 'friends'}
                  onClick={() => selectMode('friends')}
                >
                  Play with friends
                </button>
                <button
                  type="button"
                  data-testid="mode-solo"
                  aria-pressed={mode === 'solo'}
                  onClick={() => selectMode('solo')}
                >
                  Solo with bots
                </button>
              </div>
            </div>
            <div className="field-group">
              <span className="field-label" id="seat-config-label">Seats</span>
              <ul className="seat-config" aria-labelledby="seat-config-label">
                <li className="seat-row" style={{ '--seat': 'var(--bgc-seat-0)' } as CSSProperties}>
                  <span className="seat-id">
                    <span className="shape" aria-hidden="true">{SEAT_SHAPES[0]}</span>
                    <span>Seat 1</span>
                  </span>
                  <span className="seat-host-badge" data-testid="host-seat-label">{hostLabel}</span>
                </li>
                {Array.from({ length: players - 1 }, (_, offset) => {
                  const seatIndex = offset + 1;
                  const seatNum = seatIndex + 1;
                  const isBot = activeBots.includes(seatIndex);
                  return (
                    <li key={seatIndex} className="seat-row" data-testid={`seat-config-${seatNum}`} style={{ '--seat': `var(--bgc-seat-${seatIndex % SEAT_SHAPES.length})` } as CSSProperties}>
                      <span className="seat-id">
                        <span className="shape" aria-hidden="true">{SEAT_SHAPES[seatIndex % SEAT_SHAPES.length]}</span>
                        <span>Seat {seatNum}</span>
                      </span>
                      <div className="seat-role-toggle" role="group" aria-label={`Seat ${seatNum} role`}>
                        <button
                          type="button"
                          data-role="open"
                          data-testid={`seat-${seatNum}-open`}
                          aria-pressed={!isBot}
                          onClick={() => setSeatRole(seatIndex, 'open')}
                        >
                          Open seat
                        </button>
                        <button
                          type="button"
                          data-role="bot"
                          data-testid={`seat-${seatNum}-bot`}
                          aria-pressed={isBot}
                          onClick={() => setSeatRole(seatIndex, 'bot')}
                        >
                          Bot
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          </>
        )}
        <button className="primary" aria-busy={busy || undefined} disabled={busy || !game}>
          {busy ? 'Starting table…' : 'Start table'}
        </button>
      </form>
      {error && <RecoveryPanel error={error} linkToken={linkToken} />}
    </section>
  );
}

type QueueState = 'checking' | 'live' | 'finished' | 'unreachable' | 'revoked';
type Item = { tableId: string; yourTurn: boolean; game: string; status: string; rank: number; state: QueueState; order: number; turnDeadlineMs?: number; skewMs?: number };
type PeekResult = Omit<Item, 'tableId' | 'order'> | { missing: true };

const PEEK_TIMEOUT_MS = 3_000;
const FLUSH_COALESCE_MS = 150;

/** One look at a table: open its socket, read the first frame, close. Times out within 3s and checks 404 on early close. */
function peek(tableId: string, token: string): { promise: Promise<PeekResult>; cancel: () => void } {
  let ws: WebSocket | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let abortCtrl: AbortController | null = null;
  let finished = false;
  const savedGame = seats()[tableId]?.game;
  let resolveDone!: (res: PeekResult) => void;

  const finish = (res: PeekResult) => {
    if (finished) return;
    finished = true;
    clearTimeout(timer);
    abortCtrl?.abort();
    try { ws?.close(); } catch {}
    resolveDone(res);
  };

  const unknown: Omit<Item, 'tableId' | 'order'> = {
    yourTurn: false,
    game: '',
    status: 'Could not reach this table',
    rank: 4,
    state: 'unreachable',
  };

  const promise = new Promise<PeekResult>((done) => {
    resolveDone = done;
    const deadline = Date.now() + PEEK_TIMEOUT_MS;
    timer = setTimeout(() => finish(unknown), PEEK_TIMEOUT_MS);

    try {
      ws = new WebSocket(wsUrl(tableId, token));
    } catch {
      finish(unknown);
      return;
    }

    ws.onclose = () => {
      if (finished) return;
      const remaining = deadline - Date.now();
      if (remaining < 150) return finish(unknown);
      abortCtrl = new AbortController();
      fetch(apiUrl(`/tables/${tableId}`), { signal: abortCtrl.signal })
        .then(async (res) => {
          if (res.status === 404) return finish({ missing: true });
          if (res.ok) {
            const json = await res.json().catch(() => null);
            const game = typeof json?.versionId === 'string' ? json.versionId.split('@')[0] : '';
            if (json?.revoked) {
              return finish({ yourTurn: false, game, status: 'Withdrawn by its creator', rank: 4, state: 'revoked' });
            }
            return finish({ ...unknown, game });
          }
          finish(unknown);
        })
        .catch(() => finish(unknown));
    };

    ws.onmessage = (e) => {
      if (finished) return;
      let m: ServerMessage;
      try { m = JSON.parse(e.data) as ServerMessage; } catch { return; }
      if (m.t === 'revoked') {
        updateSeatMeta(tableId, { status: m.reason || 'Withdrawn by its creator' });
        return finish({ yourTurn: false, game: savedGame ?? '', status: 'Withdrawn by its creator', rank: 4, state: 'revoked' });
      }
      if (m.t !== 'frame') return;
      const f: Frame = m.frame;
      const game = savedGame || f.version.split('@')[0];
      const yours = !f.outcome && f.seat !== null && f.activeSeats.includes(f.seat);
      const hasTimer = !f.outcome && typeof f.turnDeadlineMs === 'number';
      const status = f.outcome ? 'Finished' : yours ? 'Your turn' : 'Waiting for others';
      updateSeatMeta(tableId, { game, status });
      finish({
        yourTurn: yours,
        game,
        status,
        rank: yours ? 0 : f.outcome ? 3 : 1,
        state: f.outcome ? 'finished' : 'live',
        ...(hasTimer ? { turnDeadlineMs: f.turnDeadlineMs, skewMs: computeSkewMs(f.serverNowMs) } : {}),
      });
    };
  });

  return {
    promise,
    cancel: () => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      abortCtrl?.abort();
      try { ws?.close(); } catch {}
    },
  };
}

const sortItems = (list: Item[]) => [...list].sort((a, b) => a.rank - b.rank || (a.turnDeadlineMs ?? Infinity) - (b.turnDeadlineMs ?? Infinity) || a.order - b.order);

function Queue() {
  useDocumentTitle(formatShellTitle('Your Turn'));
  const [nowMs, setNowMs] = useState(() => Date.now());
  const tokensRef = useRef<Record<string, string>>({});
  const probesRef = useRef<Map<string, () => void>>(new Map());
  const dismissedRef = useRef<Set<string>>(new Set());
  const pendingUpdatesRef = useRef<Map<string, PeekResult>>(new Map());
  const flushTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const [items, setItems] = useState<Item[]>(() => {
    const entries = Object.entries(seats());
    const map: Record<string, string> = {};
    const initial = entries.map(([tableId, s], order): Item => {
      map[tableId] = s.token;
      return { tableId, yourTurn: false, game: s.game ?? '', status: 'Checking…', rank: 2, state: 'checking', order };
    });
    tokensRef.current = map;
    return initial;
  });

  const flushPending = useCallback(() => {
    clearTimeout(flushTimerRef.current);
    flushTimerRef.current = undefined;
    if (!pendingUpdatesRef.current.size) return;
    const batch = new Map(pendingUpdatesRef.current);
    pendingUpdatesRef.current.clear();
    setItems((prev) => {
      const next: Item[] = [];
      for (const item of prev) {
        if (dismissedRef.current.has(item.tableId)) continue;
        const update = batch.get(item.tableId);
        if (!update) {
          next.push(item);
        } else if ('missing' in update) {
          removeSeat(item.tableId);
          dismissedRef.current.add(item.tableId);
        } else {
          next.push({
            ...item,
            ...update,
            game: update.game || item.game,
          });
        }
      }
      return sortItems(next);
    });
  }, []);

  const probeOne = useCallback((tableId: string, token: string, immediate = false) => {
    probesRef.current.get(tableId)?.();
    const { promise, cancel } = peek(tableId, token);
    probesRef.current.set(tableId, cancel);
    void promise.then((res) => {
      if (probesRef.current.get(tableId) === cancel) probesRef.current.delete(tableId);
      if (dismissedRef.current.has(tableId)) return;
      pendingUpdatesRef.current.set(tableId, res);
      if (immediate || probesRef.current.size === 0) {
        flushPending();
      } else if (!flushTimerRef.current) {
        flushTimerRef.current = setTimeout(flushPending, FLUSH_COALESCE_MS);
      }
    });
  }, [flushPending]);

  useEffect(() => {
    for (const [tableId, token] of Object.entries(tokensRef.current)) {
      probeOne(tableId, token);
    }
    return () => {
      clearTimeout(flushTimerRef.current);
      for (const cancel of probesRef.current.values()) cancel();
      probesRef.current.clear();
    };
  }, [probeOne]);

  const dismiss = (tableId: string) => {
    dismissedRef.current.add(tableId);
    probesRef.current.get(tableId)?.();
    probesRef.current.delete(tableId);
    pendingUpdatesRef.current.delete(tableId);
    removeSeat(tableId);
    setItems((prev) => prev.filter((i) => i.tableId !== tableId));
  };

  const retry = (tableId: string) => {
    const token = tokensRef.current[tableId];
    if (!token) return;
    setItems((prev) =>
      sortItems(prev.map((i) => (i.tableId === tableId ? { ...i, yourTurn: false, status: 'Checking…', rank: 2, state: 'checking' } : i))),
    );
    probeOne(tableId, token, true);
  };

  const hasTimed = items.some((i) => typeof i.turnDeadlineMs === 'number');
  useEffect(() => {
    if (!hasTimed) return;
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, [hasTimed]);

  const waiting = items.filter((i) => i.yourTurn).length;
  const checking = items.filter((i) => i.state === 'checking').length;
  const summary = !items.length
    ? 'You have no tables on this device yet. Open a game link or an invite to join one.'
    : waiting
      ? `${waiting} ${waiting === 1 ? 'table waits' : 'tables wait'} on you.`
      : checking
        ? 'Checking your tables…'
        : 'Nothing waits on you right now.';

  return (
    <section className="card">
      <h1>Your turn</h1>
      <p className="queue-summary">{summary}</p>
      <ul className="queue">
        {items.map((i) => {
          const shortId = i.tableId.slice(0, 6);
          const rem = typeof i.turnDeadlineMs === 'number' ? remainingTurnMs(i.turnDeadlineMs, nowMs, i.skewMs ?? 0) : null;
          const low = rem !== null && isLowTime(rem);
          const timeText = rem !== null ? formatCountdown(rem) : null;
          const dismissLabel = i.state === 'revoked' ? 'Remove' : 'Dismiss';
          const rowClass = `queue-row${i.yourTurn ? ' mine' : ''}${i.state === 'unreachable' || i.state === 'revoked' ? ' unreachable' : ''}${i.state === 'checking' ? ' checking' : ''}`;
          return (
            <li key={i.tableId} className={rowClass} data-state={i.state}>
              <a
                href={`/t/${i.tableId}`}
                data-testid="queue-item"
                data-table-id={i.tableId}
                data-your-turn={String(i.yourTurn)}
                className={`queue-link${i.yourTurn ? ' mine' : ''}`}
              >
                <span className="queue-info">
                  {i.game && <span className="game">{i.game}</span>}
                  <span className="table-id">Table {shortId}</span>
                </span>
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
              <div className="queue-actions">
                {i.state === 'unreachable' && (
                  <button
                    type="button"
                    className="secondary queue-btn"
                    onClick={() => retry(i.tableId)}
                    aria-label={`Retry Table ${shortId}`}
                  >
                    Retry
                  </button>
                )}
                <button
                  type="button"
                  className={`${i.state === 'finished' || i.state === 'unreachable' || i.state === 'revoked' ? 'secondary' : 'quiet'} queue-btn`}
                  data-testid={`dismiss-${i.tableId}`}
                  onClick={() => dismiss(i.tableId)}
                  aria-label={`${dismissLabel} Table ${shortId}`}
                >
                  {dismissLabel}
                </button>
              </div>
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
      cur.notifications !== s.notifications ||
      cur.graphics !== s.graphics
    ) {
      saveSettings({
        ...cur,
        text: s.text,
        motion: s.motion,
        contrast: s.contrast,
        muted: Boolean(s.muted),
        turnSound: s.turnSound,
        notifications: s.notifications,
        graphics: s.graphics,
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
