import { displaySettings, motionOf, motionToken, preferences, speeds } from './preferences.ts';
// The Board Game Commons platform shell (PRD §9): join, game landing, Your-turn queue, settings. Pages are full loads;
// the only client state worth keeping across them is the seat tokens in store.ts. Published as
// @boardgamecommons/shell (ticket 62): a host mounts <Shell />; the Reference host's own page is main.tsx.
import { OwnPage } from './own-page.ts';
import { Suspense, lazy, useCallback, useContext, useEffect, useRef, useState, type CSSProperties, type FormEvent, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { useBackCloses } from './back.ts';
import { BOT_DIFFICULTIES, SEAT_SHAPES, applySettings, type BotDifficulty, type Frame, type GameOption, type OptionValues, type Platform, type ServerMessage, type Settings } from '@boardgamecommons/core';
import { SEAT_LOST, api, asTester, clearHotSeats, lastNickname, lastSeatToken, loadHotSeats, openSocket, playsLocally, pushWarnLowTime, removeSeat, request, saveHotSeats, saveSeat, saveSettings, seats, setApiBase, setLocalPlay, setPushWarnLowTime, settings, startTable, testerId, updateSeatMeta, type ApiError, type LocalSeat, type OpenTableListing, type SeatEntry, type TableVisibility } from './store.ts';
import { TURN_TIMER_PRESETS, computeSkewMs, formatCountdown, isLowTime, remainingTurnMs } from './turn-clock.ts';
import { disablePushSubscriptions, enableAlerts, getExistingPushSubscription, getPushSupport, pushSupportMessage, removeSeatPushSubscription, sendTestPushAlert, syncAllSeatPushSubscriptions, syncSeatPushSubscription } from './push.ts';
import { goToTable } from './local/games.ts';
import { TOKEN as LOCAL_TOKEN, deleteLocalTable, hasLesson, isLesson, isLocal, shortId as shortTableId, type TableSocket } from './local/room.ts';
import { BlockedPlayers } from './people.tsx';
import { isCapError, RecoveryPanel } from './recovery.tsx';
import type { RuleSectionId } from './rules.ts';
import { useRules } from './use-rules.tsx';
import { clampBotCount, formatBotDifficulty, landingSeatSummary, normalizeBotSeats, resizeBotSeats, seatPreviewEntries, toggleBotSeat, trailingBotIndices } from './seats.ts';
import { computeMatchResult, formatCompletionDate, outcomeLabel, type MatchOutcomeResult } from './match-summary.ts';
import { ModalShell } from './modal-shell.tsx';
import { WaitingElsewhere } from './waiting.tsx';
import { AccountContext, useSeating, type ShellAccount } from './account.tsx';
import { Arrival } from './arrival.tsx';
import { OptionsFold, optionsText, optionsToSend } from './options.tsx';
import { GameArt, KnownTable, MoreGamesLink, Table, type MoreGames, type TableInfo } from './table.tsx';

const SharedBallot = lazy(() => import('./shared-ballot.tsx').then(m => ({ default: m.SharedBallot })));
const ImportLesson = lazy(() => import('./lesson-studio.tsx').then(m => ({ default: m.ImportLesson })));
const SharedLesson = lazy(() => import('./lesson-studio.tsx').then(m => ({ default: m.SharedLesson })));
const LearnPage = lazy(() => import('./lesson.tsx').then(m => ({ default: m.LearnPage })));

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

/** Keeps `document.title` aligned with the active Kit Shell view and async loaded game or table metadata. `null` leaves it alone. */
export function useDocumentTitle(title: string | null) {
  useEffect(() => {
    if (typeof document !== 'undefined' && title !== null) document.title = title;
  }, [title]);
}

function App() {
  const path = location.pathname;
  const ownPage = useContext(OwnPage);
  const [helpOpen, setHelpOpen] = useState(false);
  const [helpGame, setHelpGame] = useState<string>();
  let m: RegExpMatchArray | null;
  const page = (m = path.match(/^\/t\/([^/]+)/)) ? (new URLSearchParams(location.search).has('shared') ? <SharedTablePage tableId={m[1]} /> : <TablePage tableId={m[1]} />)
    : (m = path.match(/^\/g\/([^/]+)\/dashboard/)) ? <DashboardPage linkToken={m[1]} />
    : (m = path.match(/^\/g\/([^/]+)\/learn/)) ? <Suspense>{location.hash.startsWith('#exercise=') ? <SharedLesson linkToken={m[1]} /> : <LearnPage linkToken={m[1]} />}</Suspense>
    : (m = path.match(/^\/g\/([^/]+)/)) ? <Landing linkToken={m[1]} />
    : path === '/queue' ? <Queue />
    : <Home />;
  const openHelp = () => {
    const detail: { tab: 'rules'; handled: boolean; gameId?: string } = { tab: 'rules', handled: false };
    window.dispatchEvent(new CustomEvent('bgc:open-help', { detail }));
    if (detail.handled) return;
    setHelpGame(detail.gameId);
    setHelpOpen(true);
  };
  return (
    <ModalShell
      banner={ownPage || /^\/[tg]\//.test(path)}
      header={(
        <>
          <a className="brand" href="/queue">Board Game Commons</a>
          {/* A seated table puts its turn banner and actions here, so a table has one bar above the game. */}
          <div id="top-slot" className="slot" />
          <a className="nav" href="/queue">Your turn</a>
          <button type="button" className="nav help-nav icon-btn quiet" data-testid="shell-help" aria-label="Help" data-tooltip="Help" onClick={openHelp}>
            <svg className="icon" viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <circle cx="10" cy="10" r="7.5" />
              <path d="M7.8 7.6a2.3 2.3 0 0 1 4.4.8c0 1.4-2.2 1.8-2.2 3.1" />
              <circle cx="10" cy="14.3" r="0.65" fill="currentColor" stroke="none" />
            </svg>
            <span className="help-nav-label">Help</span>
          </button>
          <Settings />
        </>
      )}
      below={<WaitingElsewhere here={m && path.startsWith('/t/') ? m[1] : null} />}
    >
      <main>{page}</main>
      <HelpDialog key={helpGame} game={helpGame} open={helpOpen} onClose={() => setHelpOpen(false)} />
    </ModalShell>
  );
}

function HelpDialog({ game = 'harbour-watch', open, onClose }: { game?: string; open: boolean; onClose(): void }) {
  useBackCloses(open, onClose);
  const ref = useRef<HTMLDialogElement>(null);
  const [gameId, setGameId] = useState(game);
  const [section, setSection] = useState<RuleSectionId>('overview');
  const { rules, waiting } = useRules(open);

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
        <h2 id="help-dialog-title">Game Rules</h2>
        <button type="button" className="secondary ballot-close" onClick={onClose}>Close</button>
      </div>
      <div className="help-body" aria-busy={!rules && !waiting}>
        {waiting}
        {rules && <>
        <label htmlFor="help-game-select">Game rulebook</label>
        <select
          id="help-game-select"
          value={gameId}
          onChange={(e) => {
            setGameId(e.target.value);
            setSection('overview');
          }}
        >
          {Object.values(rules.SHELL_RULEBOOKS).filter((rb) => rb.listed !== false || rb.gameId === gameId).map((rb) => (
            <option key={rb.gameId} value={rb.gameId}>{rb.title} ({rb.seats})</option>
          ))}
        </select>
        <nav className="rule-pills" aria-label="Rulebook sections">
          {rules.rulebookFor(gameId).sections.map((sec) => (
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
        {rules.rulebookFor(gameId).sections.filter((s) => s.id === section).map((sec) => (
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
        </>}
      </div>
    </dialog>
  );
}

function formatTurnTimer(turnSeconds: number | null): string {
  if (turnSeconds === null || turnSeconds <= 0) return 'No turn timer';
  if (turnSeconds >= 86_400) {
    const days = Math.round(turnSeconds / 86_400);
    return `${days}d turn timer`;
  }
  if (turnSeconds >= 3_600) {
    const hours = Math.round(turnSeconds / 3_600);
    return `${hours}h turn timer`;
  }
  if (turnSeconds >= 60 && turnSeconds % 60 === 0) {
    return `${turnSeconds / 60}m turn timer`;
  }
  return `${turnSeconds}s turn timer`;
}

function Home() {
  useDocumentTitle(formatShellTitle('Play'));
  const [tables, setTables] = useState<OpenTableListing[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    void api('GET', '/tables?visibility=public', undefined, asTester()).then((r: any) => {
      if (cancelled) return;
      setTables(Array.isArray(r?.tables) ? r.tables : []);
      setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="home-stack">
      <section className="card">
        <h1>Board Game Commons</h1>
        <p>Open a game link or a table invite to play. Tables you have joined on this device wait in your queue.</p>
        <a className="btn secondary" href="/queue">Open your queue</a>
      </section>
      <section className="card" aria-labelledby="home-public-tables-heading" data-testid="home-public-tables">
        <h2 id="home-public-tables-heading">Open public tables</h2>
        {loading ? (
          <p className="landing-helper">Loading…</p>
        ) : tables.length === 0 ? (
          <p className="landing-helper" data-testid="public-tables-empty">
            No open tables
          </p>
        ) : (
          <ul className="open-tables-list" data-testid="public-tables-list">
            {tables.map((t) => {
              const taken = t.humanSeatsTaken + t.botCount;
              return (
                <li key={t.tableId} className="open-table-row" data-testid={`public-table-${t.tableId}`}>
                  <div className="open-table-info">
                    <div className="open-table-head">
                      <strong>{t.gameName}</strong>
                      <span className="seat-pill">{taken}/{t.seats} seats</span>
                    </div>
                    <p className="open-table-meta">
                      {t.hostNickname ? `Hosted by ${t.hostNickname}` : 'Open seat'} · {formatTurnTimer(t.turnSeconds)} · {t.openHumanSeats} open {t.openHumanSeats === 1 ? 'seat' : 'seats'}{t.changedOptions?.length ? ` · ${optionsText(t.changedOptions)}` : ''}
                    </p>
                  </div>
                  <a className="btn primary" href={`/t/${encodeURIComponent(t.tableId)}`}>Join table</a>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}

// Only a Designer opens it, so players don't download it on a host that splits its code.
const Dashboard = lazy(() => import('./dashboard.tsx').then((m) => ({ default: m.Dashboard })));

function DashboardPage({ linkToken }: { linkToken: string }) {
  const [gameName, setGameName] = useState<string | null>(null);
  useDocumentTitle(formatShellTitle(gameName ? `${gameName} Playtest Results` : 'Playtest Results'));
  return <Suspense><Dashboard linkToken={linkToken} onGameName={setGameName} /></Suspense>;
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
  const [seat, setSeat] = useState<(LocalSeat & Pick<SeatEntry, 'guest'>) | undefined>(() => (reclaimToken ? undefined : isLesson(tableId) ? { token: LOCAL_TOKEN, nickname: '' } : seats()[tableId]));
  const [watching, setWatching] = useState(() => {
    const p = new URLSearchParams(location.search).get('watch');
    return p === '1' || p === 'true';
  });
  const [reclaiming, setReclaiming] = useState(Boolean(reclaimToken));
  const [reclaimError, setReclaimError] = useState('');
  const [gameName, setGameName] = useState<string | null>(null);
  const shortId = shortTableId(tableId);
  const account = useContext(AccountContext);
  const signedIn = useRef(false);
  signedIn.current = account !== null; // a recovered seat stays a guest's (arrival.tsx)
  const [seatHere, setSeatHere] = useState<'unknown' | 'asking' | 'none' | 'failed'>('unknown'); // what the player's account says
  const openMine = useCallback(async () => {
    if (!account || account === 'checking') return false;
    setSeatHere('asking');
    try {
      const mine = await account.openSeat(tableId);
      if (mine) setSeat(saveSeat(tableId, mine.token, mine.nickname, mine.gameName, { remember: false, linked: true }));
      setSeatHere('none');
      return mine !== null;
    } catch {
      setSeatHere('failed');
      return false;
    }
  }, [account, tableId]);
  const looksForSeat = !seat && !watching && !reclaiming && !isLocal(tableId) && account !== null;
  useEffect(() => {
    if (looksForSeat && seatHere === 'unknown') void openMine();
  }, [looksForSeat, seatHere, openMine]);
  const arriving = !seat && !watching && !reclaiming;
  useDocumentTitle(arriving ? null : formatShellTitle(gameName ? `${gameName} — Table ${shortId}` : `Table ${shortId}`));

  useEffect(() => {
    if (!reclaimToken) return;
    let cancelled = false;
    api('POST', `/tables/${tableId}/reclaim`, { token: reclaimToken, testerId: testerId() }).then((r) => {
      if (cancelled) return;
      setReclaiming(false);
      if (r.error) {
        setReclaimError(r.error);
        setSeat(seats()[tableId]);
      } else {
        setSeat(saveSeat(tableId, r.token, r.nickname, null, { guest: signedIn.current }));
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
  // One Table from arriving to playing: the game it loaded for a guest is the game they then play.
  return (
    <Table
      tableId={tableId}
      token={seat?.token ?? null}
      nickname={seat?.nickname ?? ''}
      guest={seat?.guest}
      onLost={isLocal(tableId) || seat?.guest ? undefined : openMine}
      onTakeSeat={() => setWatching(false)}
      onGameName={setGameName}
      arrival={!arriving || isLocal(tableId) ? undefined : (info) => (
        <Arrival
          tableId={tableId} info={info} onSeated={setSeat} onWatch={() => setWatching(true)} initialError={reclaimError}
          looking={account === null || seatHere === 'none' ? null : { failed: seatHere === 'failed', again: () => void openMine(), asGuest: () => setSeatHere('none') }}
        />
      )}
    />
  );
}

function NicknameField({ value, onChange }: { value: string; onChange(v: string): void }) {
  return (
    <>
      <label htmlFor="nickname">Nickname</label>
      <input id="nickname" name="nickname" autoComplete="nickname" maxLength={40} required value={value} onChange={(e) => onChange(e.target.value)} />
    </>
  );
}

/** Adds a player to a shared device. An invited guest meets `Arrival` instead. */
function SharedJoin({ tableId, onSeated }: { tableId: string; onSeated(s: LocalSeat): void }) {
  const [nickname, setNickname] = useState('');
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const from = await lastSeatToken(tableId, undefined, nickname);
    const r = await api('POST', `/tables/${tableId}/join`, { nickname: nickname.trim(), testerId: testerId(), ...(from ? { from } : {}) });
    setBusy(false);
    if (r.error) setError(r);
    else onSeated({ token: r.token, nickname: nickname.trim(), id: r.seat });
  };
  return (
    <section className="card">
      <h1>Join this table</h1>
      {error && isCapError(error) ? <RecoveryPanel error={error} audience="player" /> : (
        <form onSubmit={submit} className="form">
          <NicknameField value={nickname} onChange={setNickname} />
          <button className="primary" data-testid="join" aria-busy={busy || undefined} disabled={busy}>
            {busy ? 'Taking seat…' : 'Take a seat'}
          </button>
        </form>
      )}
      {error && !isCapError(error) && <p className="msg" data-testid="message" role="alert">{error.error}</p>}
    </section>
  );
}

type SharedMode = { kind: 'public' | 'choose' | 'join' } | { kind: 'covered' | 'private'; seat: LocalSeat };

function SharedTablePage({ tableId }: { tableId: string }) {
  const initial = loadHotSeats(tableId);
  const [localSeats, setLocalSeats] = useState<LocalSeat[]>(initial.seats);
  const [persistSeats, setPersistSeats] = useState<boolean>(initial.persisted);
  const [mode, setMode] = useState<SharedMode>({ kind: 'public' });
  const [gameName, setGameName] = useState<string | null>(null);
  const shortId = shortTableId(tableId);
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
      <SharedJoin tableId={tableId} onSeated={seat => {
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
        {frame?.tableBallot && <Suspense><SharedBallot key={frame.tableBallot.key} tableId={tableId} frame={frame} seats={localSeats} /></Suspense>}
      </>
    )}
  />;
}

const EXTENDED_SHAPES = [...SEAT_SHAPES, '★', '✚', '⬟', '⬢'];

function Landing({ linkToken }: { linkToken: string }) {
  const seating = useSeating();
  const [nickname, setNickname] = useState(lastNickname);
  const [game, setGame] = useState<{ name: string; minSeats: number; maxSeats: number; botDifficulty?: boolean; options?: GameOption[]; publicListed?: boolean; openTables?: OpenTableListing[] } | null>(null);
  const [players, setPlayers] = useState(0);
  const [learnable, setLearnable] = useState(false);
  const [botSeats, setBotSeats] = useState<number[]>([]);
  const [botDifficulty, setBotDifficulty] = useState<BotDifficulty>('normal');
  const [options, setOptions] = useState<OptionValues>({});
  const [turnTimer, setTurnTimer] = useState('');
  const [visibility, setVisibility] = useState<TableVisibility>('private');
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);
  const friendsBtnRef = useRef<HTMLButtonElement>(null);
  const botsBtnRef = useRef<HTMLButtonElement>(null);
  const difficultyBtnRefs = useRef<Record<BotDifficulty, HTMLButtonElement | null>>({
    easy: null,
    normal: null,
    hard: null,
  });

  useDocumentTitle(formatShellTitle(game ? `Start a Table of ${game.name}` : 'Start a Table'));
  useEffect(() => {
    api('GET', `/links/${linkToken}`, undefined, asTester()).then((r: any) => {
      if (r && typeof r.minSeats === 'number') {
        setGame(r);
        if (playsLocally()) void hasLesson(linkToken).then(setLearnable);
        setPlayers(r.minSeats);
        setBotSeats([]);
        setVisibility('private');
        setBotDifficulty('normal');
        setOptions({});
      } else {
        setError(r?.error ? r : { error: 'That private link does not exist.', status: 404 });
      }
    });
  }, [linkToken]);

  const maxBots = Math.max(0, players - 1);
  const showSeatSetup = Boolean(game && players > 1);
  const effectiveBotSeats = showSeatSetup ? normalizeBotSeats(players, botSeats) : [];
  const effectiveBotCount = effectiveBotSeats.length;
  const mode: 'friends' | 'bots' = effectiveBotCount > 0 ? 'bots' : 'friends';
  const activeDifficulty = effectiveBotCount > 0 && game?.botDifficulty ? botDifficulty : undefined;
  const preview = game && players > 0 ? seatPreviewEntries(players, effectiveBotSeats, seating.name ?? nickname, activeDifficulty) : [];
  const openTables = Array.isArray(game?.openTables) ? game.openTables : [];

  const selectPlayers = (nextPlayers: number) => {
    setPlayers(nextPlayers);
    setBotSeats((prev) => resizeBotSeats(players, nextPlayers, prev));
  };

  const chooseFriends = () => {
    setBotSeats([]);
  };

  const chooseBots = () => {
    if (maxBots <= 0) return;
    setBotSeats((prev) => {
      const normalized = normalizeBotSeats(players, prev);
      return normalized.length > 0 ? normalized : trailingBotIndices(players, maxBots);
    });
  };

  const setSeatRole = (seatIndex: number, isBot: boolean) => {
    setBotSeats((prev) => toggleBotSeat(players, prev, seatIndex, isBot));
  };

  const onModeKeyDown = (e: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
      e.preventDefault();
      if (mode === 'friends') {
        chooseBots();
        botsBtnRef.current?.focus();
      } else {
        chooseFriends();
        friendsBtnRef.current?.focus();
      }
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (mode === 'bots') {
        chooseFriends();
        friendsBtnRef.current?.focus();
      } else {
        chooseBots();
        botsBtnRef.current?.focus();
      }
    }
  };

  const onDifficultyKeyDown = (e: ReactKeyboardEvent<HTMLButtonElement>) => {
    const idx = BOT_DIFFICULTIES.indexOf(botDifficulty);
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
      e.preventDefault();
      const next = BOT_DIFFICULTIES[(idx + 1) % BOT_DIFFICULTIES.length];
      setBotDifficulty(next);
      difficultyBtnRefs.current[next]?.focus();
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
      e.preventDefault();
      const prev = BOT_DIFFICULTIES[(idx - 1 + BOT_DIFFICULTIES.length) % BOT_DIFFICULTIES.length];
      setBotDifficulty(prev);
      difficultyBtnRefs.current[prev]?.focus();
    }
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const turnSeconds = turnTimer ? Number(turnTimer) : undefined;
    const effectiveVisibility: TableVisibility = game?.publicListed ? visibility : 'private';
    const r = await startTable(linkToken, players, effectiveBotSeats, seating.name ?? nickname.trim(), turnSeconds, activeDifficulty, effectiveVisibility, optionsToSend(game?.options ?? [], options, players), { remember: !seating.name, guest: seating.guest });
    if ('tableId' in r) return goToTable(r.tableId);
    setBusy(false);
    setError(r);
  };

  return (
    <div className="landing-stack">
      {openTables.length > 0 && (
        <section className="card landing-card landing-open-tables" aria-labelledby="landing-open-tables-heading" data-testid="landing-open-tables">
          <h2 id="landing-open-tables-heading">Open tables</h2>
          <ul className="open-tables-list">
            {openTables.map((t) => {
              const taken = t.humanSeatsTaken + t.botCount;
              return (
                <li key={t.tableId} className="open-table-row" data-testid={`open-table-${t.tableId}`}>
                  <div className="open-table-info">
                    <div className="open-table-head">
                      <strong>{t.hostNickname ? `Hosted by ${t.hostNickname}` : 'Open table'}</strong>
                      <span className="seat-pill">{taken}/{t.seats} seats</span>
                    </div>
                    <p className="open-table-meta">
                      {formatTurnTimer(t.turnSeconds)} · {t.openHumanSeats} open {t.openHumanSeats === 1 ? 'seat' : 'seats'}{t.changedOptions?.length ? ` · ${optionsText(t.changedOptions)}` : ''}
                    </p>
                  </div>
                  <a className="btn primary" href={`/t/${encodeURIComponent(t.tableId)}`}>Join table</a>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      <section className="card landing-card">
        <h1>{game ? `Start a table of ${game.name}` : 'Start a table'}</h1>
        <p className="landing-helper" data-testid="landing-helper">
          {game ? landingSeatSummary(players, effectiveBotCount) : error ? 'Choose a valid game link to start a table.' : 'Loading game details…'}
        </p>
        <form onSubmit={submit} className="form">
          {seating.field('Nickname', { value: nickname, onChange: setNickname })}
          {seating.other}
          <label htmlFor="players">Players</label>
          <select id="players" value={players} onChange={(e) => selectPlayers(Number(e.target.value))}>
            {game && Array.from({ length: game.maxSeats - game.minSeats + 1 }, (_, i) => game.minSeats + i).map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
          <label htmlFor="turn-timer">Turn timer</label>
          <select id="turn-timer" data-testid="turn-timer" value={turnTimer} onChange={(e) => setTurnTimer(e.target.value)}>
            {TURN_TIMER_PRESETS.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
          </select>
          {game?.options && <OptionsFold options={game.options} values={options} seats={players} onChange={(id, value) => setOptions((prev) => ({ ...prev, [id]: value }))} />}
          {game?.publicListed && (
            <div className="seat-setup" data-testid="visibility-toggle">
              <span className="field-label" id="visibility-label">Table visibility</span>
              <div className="seat-mode" role="radiogroup" aria-labelledby="visibility-label">
                <button
                  type="button"
                  role="radio"
                  aria-checked={visibility === 'private'}
                  data-testid="visibility-private"
                  onClick={() => setVisibility('private')}
                >
                  Invite only
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={visibility === 'public'}
                  data-testid="visibility-public"
                  onClick={() => setVisibility('public')}
                >
                  Public
                </button>
              </div>
            </div>
          )}
          {showSeatSetup && (
            <div className="seat-setup">
              <span className="field-label" id="seat-mode-label">Who are you playing with?</span>
              <div className="seat-mode" role="radiogroup" aria-labelledby="seat-mode-label">
                <button
                  ref={friendsBtnRef}
                  type="button"
                  role="radio"
                  aria-checked={mode === 'friends'}
                  data-testid="mode-friends"
                  onClick={chooseFriends}
                  onKeyDown={onModeKeyDown}
                >
                  Play with friends
                </button>
                <button
                  ref={botsBtnRef}
                  type="button"
                  role="radio"
                  aria-checked={mode === 'bots'}
                  data-testid="mode-bots"
                  onClick={chooseBots}
                  onKeyDown={onModeKeyDown}
                >
                  Play with bots
                </button>
              </div>
              {mode === 'bots' && maxBots > 1 && (
                <div className="bot-count-field">
                  <label htmlFor="bots">Bots</label>
                  <select
                    id="bots"
                    data-testid="bot-count"
                    value={effectiveBotCount}
                    onChange={(e) => setBotSeats(trailingBotIndices(players, clampBotCount(players, Number(e.target.value))))}
                  >
                    {Array.from({ length: maxBots }, (_, i) => i + 1).map((n) => (
                      <option key={n} value={n}>
                        {n} {n === 1 ? 'bot' : 'bots'}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              {activeDifficulty && (
                <div className="bot-difficulty-field">
                  <span className="field-label" id="bot-difficulty-label">Bot difficulty</span>
                  <div className="bot-difficulty" role="radiogroup" aria-labelledby="bot-difficulty-label">
                    {BOT_DIFFICULTIES.map((tier) => (
                      <button
                        key={tier}
                        ref={(el) => { difficultyBtnRefs.current[tier] = el; }}
                        type="button"
                        role="radio"
                        aria-checked={botDifficulty === tier}
                        tabIndex={botDifficulty === tier ? 0 : -1}
                        data-testid={`difficulty-${tier}`}
                        onClick={() => setBotDifficulty(tier)}
                        onKeyDown={onDifficultyKeyDown}
                      >
                        {formatBotDifficulty(tier)}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
          {preview.length > 0 && (
            showSeatSetup ? (
              <ul className="seat-list" aria-label="Seat setup" data-testid="seat-preview">
                {preview.map((seat) => {
                  const shape = EXTENDED_SHAPES[seat.seatIndex % EXTENDED_SHAPES.length];
                  const style = { '--seat': `var(--bgc-seat-${seat.seatIndex % SEAT_SHAPES.length})` } as CSSProperties;
                  return (
                    <li
                      key={seat.seatNumber}
                      className={`seat-row${seat.kind === 'host' ? ' host' : ''}`}
                      data-testid={`seat-row-${seat.seatIndex}`}
                      data-seat-kind={seat.kind}
                      style={style}
                    >
                      <span className="seat-row-id">
                        <span className="seat-shape" aria-hidden="true">{shape}</span>
                        <span>Seat {seat.seatNumber}</span>
                      </span>
                      {seat.kind === 'host' ? (
                        <span className="seat-host-name">{(seating.name ?? nickname).trim() || 'Player'} (Host)</span>
                      ) : (
                        <div className="seat-role-toggle" role="group" aria-label={`Seat ${seat.seatNumber} role`}>
                          <button
                            type="button"
                            data-role="open"
                            data-testid={`seat-${seat.seatIndex}-open`}
                            aria-pressed={seat.kind === 'friend'}
                            onClick={() => setSeatRole(seat.seatIndex, false)}
                          >
                            Open
                          </button>
                          <button
                            type="button"
                            data-role="bot"
                            data-testid={`seat-${seat.seatIndex}-bot`}
                            aria-pressed={seat.kind === 'bot'}
                            onClick={() => setSeatRole(seat.seatIndex, true)}
                          >
                            Bot
                          </button>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            ) : (
              <div className="seat-preview" aria-label="Seat preview" data-testid="seat-preview">
                {preview.map((seat) => (
                  <span key={seat.seatNumber} className={`seat-pill${seat.kind === 'host' ? ' host' : ''}`} data-seat-kind={seat.kind}>
                    {seat.label}
                  </span>
                ))}
              </div>
            )
          )}
          <button className="primary" aria-busy={busy || undefined} disabled={busy || !game}>
            {busy ? 'Starting table…' : 'Start table'}
          </button>
        </form>
        {/* Below the form: it is known after the rest, and nothing may move under a finger. */}
        {learnable && <div className="landing-learn lesson-actions">
          <a className="btn secondary" data-testid="try-link" href={`/g/${linkToken}/learn?turn=1`}>Try a turn</a>
          <a className="btn quiet" data-testid="learn-link" href={`/g/${linkToken}/learn`}>Learn {game?.name}</a>
        </div>}
        {game && playsLocally() && <Suspense><ImportLesson linkToken={linkToken} /></Suspense>}
        {error && <RecoveryPanel error={error} linkToken={linkToken} audience="host" />}
      </section>
    </div>
  );
}

type QueueState = 'checking' | 'live' | 'finished' | 'unreachable' | 'revoked';
type Item = {
  tableId: string;
  yourTurn: boolean;
  game: string;
  status: string;
  rank: number;
  state: QueueState;
  order: number;
  turnDeadlineMs?: number;
  skewMs?: number;
  revokedKind?: 'withdrawn' | 'bot_takeover' | 'released' | 'closed';
  result?: MatchOutcomeResult;
  score?: number | null;
  endedAt?: number;
};
type PeekResult = Omit<Item, 'tableId' | 'order'> | { missing: true };

const PEEK_TIMEOUT_MS = 3_000;
const FLUSH_COALESCE_MS = 150;

/** One look at a table: open its socket, read the first frame, close. Times out within 3s and checks 404 on early close. */
function peek(tableId: string, token: string): { promise: Promise<PeekResult>; cancel: () => void } {
  let ws: TableSocket | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let abortCtrl: AbortController | null = null;
  let finished = false;
  const saved = seats()[tableId];
  const savedGame = saved?.game;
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
      ws = openSocket(tableId, token);
    } catch {
      finish(unknown);
      return;
    }

    ws.onclose = () => {
      if (finished) return;
      const remaining = deadline - Date.now();
      if (remaining < 150) return finish(unknown);
      abortCtrl = new AbortController();
      request(`/tables/${tableId}`, { signal: abortCtrl.signal, headers: { authorization: `Bearer ${token}` } })
        .then(async (res) => {
          if (res.status === 404) return finish({ missing: true });
          if (res.ok) {
            const json = await res.json().catch(() => null);
            const game = typeof json?.versionId === 'string' ? json.versionId.split('@')[0] : '';
            if (json?.revoked) {
              return finish({ yourTurn: false, game, status: 'Withdrawn by its creator', rank: 4, state: 'revoked', revokedKind: 'withdrawn' });
            }
            if (json?.seat === null) {
              return finish({ yourTurn: false, game, status: SEAT_LOST, rank: 4, state: 'revoked', revokedKind: 'bot_takeover' });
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
        const revokedKind = m.kind ?? 'closed';
        const status = { bot_takeover: 'Bot took over your seat', withdrawn: 'Withdrawn by its creator', released: 'Your seat was given up', closed: 'Table closed' }[revokedKind];
        updateSeatMeta(tableId, { status: m.reason || status });
        return finish({
          yourTurn: false,
          game: savedGame ?? '',
          status,
          rank: 4,
          state: 'revoked',
          revokedKind,
        });
      }
      if (m.t === 'lobby') {
        const l = m.lobby;
        const game = savedGame || l.version.split('@')[0];
        const open = l.seats.filter((s) => !l.bots.includes(s) && !l.seatNames[s]).length;
        const status = open > 0 ? `Waiting for ${open} more ${open === 1 ? 'player' : 'players'}` : 'Waiting to start';
        updateSeatMeta(tableId, { game, status });
        return finish({
          yourTurn: false,
          game,
          status,
          rank: 1,
          state: 'live',
        });
      }
      if (m.t !== 'frame') return;
      const f: Frame = m.frame;
      const game = savedGame || f.version.split('@')[0];
      const yours = !f.outcome && f.seat !== null && f.activeSeats.includes(f.seat);
      const hasTimer = !f.outcome && typeof f.turnDeadlineMs === 'number';
      if (f.outcome) {
        const result = computeMatchResult(f.outcome, f.seat, f.teams);
        const rawScore = f.seat !== null ? f.outcome.scores?.[f.seat] : undefined;
        const score = typeof rawScore === 'number' && Number.isFinite(rawScore) ? rawScore : null;
        const status = result ? outcomeLabel(result) : 'Finished';
        const doneWithEndedAt = (endedAt?: number) => {
          if (finished) return;
          updateSeatMeta(tableId, {
            game,
            status,
            ...(result ? { result } : {}),
            score,
            ...(endedAt !== undefined ? { endedAt } : {}),
          });
          finish({
            yourTurn: false,
            game,
            status,
            rank: 3,
            state: 'finished',
            ...(result ? { result } : {}),
            score,
            ...(endedAt !== undefined ? { endedAt } : {}),
          });
        };
        if (typeof saved?.endedAt === 'number') {
          doneWithEndedAt(saved.endedAt);
          return;
        }
        // The frame already said how it ended: neither closing nor running out of time may read as a lost connection.
        clearTimeout(timer);
        timer = setTimeout(() => doneWithEndedAt(undefined), Math.max(0, deadline - Date.now()));
        if (ws) ws.onclose = null;
        try { ws?.close(); } catch {}
        const remaining = deadline - Date.now();
        if (remaining < 150) {
          doneWithEndedAt(undefined);
          return;
        }
        abortCtrl = new AbortController();
        request(`/tables/${tableId}`, { signal: abortCtrl.signal })
          .then(async (res) => {
            if (!res.ok) return doneWithEndedAt(undefined);
            const json = await res.json().catch(() => null);
            const endedAt = typeof json?.endedAt === 'number' ? json.endedAt : undefined;
            doneWithEndedAt(endedAt);
          })
          .catch(() => doneWithEndedAt(undefined));
        return;
      }
      const status = yours ? 'Your turn' : 'Waiting for others';
      updateSeatMeta(tableId, { game, status });
      finish({
        yourTurn: yours,
        game,
        status,
        rank: yours ? 0 : 1,
        state: 'live',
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
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [leavingId, setLeavingId] = useState<string | null>(null);
  const [leaveError, setLeaveError] = useState<{ tableId: string; message: string } | null>(null);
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
      if (s.result) {
        return {
          tableId,
          yourTurn: false,
          game: s.game ?? '',
          status: outcomeLabel(s.result),
          rank: 3,
          state: 'finished',
          order,
          result: s.result,
          score: s.score ?? null,
          endedAt: s.endedAt,
        };
      }
      return { tableId, yourTurn: false, game: s.game ?? '', status: 'Checking…', rank: 2, state: 'checking', order };
    });
    tokensRef.current = map;
    return sortItems(initial);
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
        } else if (item.state === 'finished' && update.state === 'unreachable') {
          next.push(item); // how it ended is saved here; it needs no answer from the table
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
    if (isLocal(tableId)) void deleteLocalTable(tableId);
    setConfirmingId((cur) => (cur === tableId ? null : cur));
    setLeaveError((cur) => (cur?.tableId === tableId ? null : cur));
    setItems((prev) => prev.filter((i) => i.tableId !== tableId));
  };

  const leaveAndRemove = async (tableId: string) => {
    const token = tokensRef.current[tableId];
    if (!token || leavingId) return;
    setLeavingId(tableId);
    setLeaveError(null);
    const r = await api('POST', `/tables/${tableId}/leave`, { token });
    setLeavingId(null);
    if (r.error) {
      setLeaveError({ tableId, message: r.error });
      return;
    }
    dismiss(tableId);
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

  const activeItems = items.filter((i) => i.state !== 'finished');
  const completedItems = items.filter((i) => i.state === 'finished');
  const waiting = activeItems.filter((i) => i.yourTurn).length;
  const checking = activeItems.filter((i) => i.state === 'checking').length;
  const summary = !items.length
    ? 'You have no tables on this device yet. Open a game link or an invite to join one.'
    : waiting
      ? `${waiting} ${waiting === 1 ? 'table waits' : 'tables wait'} on you.`
      : checking
        ? 'Checking your tables…'
        : 'Nothing waits on you right now.';

  const renderRow = (i: Item) => {
    const shortId = shortTableId(i.tableId);
    const rem = typeof i.turnDeadlineMs === 'number' ? remainingTurnMs(i.turnDeadlineMs, nowMs, i.skewMs ?? 0) : null;
    const low = rem !== null && isLowTime(rem);
    const timeText = rem !== null ? formatCountdown(rem) : null;
    // Only a table that is over, or a seat that is gone, can go without a question.
    const needsConfirm = i.state === 'live' || i.state === 'checking' || i.state === 'unreachable';
    const isConfirming = needsConfirm && confirmingId === i.tableId;
    const isLeaving = leavingId === i.tableId;
    const rowError = leaveError?.tableId === i.tableId ? leaveError.message : '';
    const dismissLabel = i.state === 'revoked' ? 'Remove' : needsConfirm ? 'Leave' : 'Dismiss';
    const completedDate = i.state === 'finished' ? formatCompletionDate(i.endedAt, nowMs) : null;
    const hasScore = i.state === 'finished' && typeof i.score === 'number' && Number.isFinite(i.score);
    const rowClass = `queue-row${i.yourTurn ? ' mine' : ''}${i.state === 'unreachable' || i.state === 'revoked' ? ' unreachable' : ''}${i.state === 'checking' ? ' checking' : ''}${i.state === 'finished' ? ' finished' : ''}${isConfirming ? ' confirming' : ''}`;
    return (
      <li key={i.tableId} className={rowClass} data-state={i.state} data-revoked-kind={i.revokedKind} data-result={i.result}>
        <a
          href={`/t/${i.tableId}`}
          data-testid="queue-item"
          data-table-id={i.tableId}
          data-your-turn={String(i.yourTurn)}
          className={`queue-link${i.yourTurn ? ' mine' : ''}`}
        >
          <span className="queue-info">
            {i.game && <span className="game">{i.game}</span>}
            <span className="table-id">
              Table {shortId}
              {completedDate && <> · {completedDate}</>}
            </span>
          </span>
          {i.state === 'finished' ? (
            <span className="queue-outcome">
              {hasScore && (
                <span className="queue-score" data-testid="queue-score">{i.score} pts</span>
              )}
              <span
                className={`queue-badge${i.result ? ` queue-badge-${i.result}` : ''}`}
                data-testid="queue-outcome-badge"
                data-result={i.result}
              >
                {i.result ? outcomeLabel(i.result) : i.status}
              </span>
            </span>
          ) : (
            <span className="status">{i.status}</span>
          )}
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
            aria-expanded={needsConfirm ? isConfirming : undefined}
            aria-controls={needsConfirm ? `queue-confirm-${i.tableId}` : undefined}
            onClick={() => {
              if (needsConfirm) {
                setLeaveError(null);
                setConfirmingId((cur) => (cur === i.tableId ? null : i.tableId));
              } else {
                dismiss(i.tableId);
              }
            }}
            aria-label={`${dismissLabel} Table ${shortId}`}
          >
            {dismissLabel}
          </button>
        </div>
        {isConfirming && (
          <div
            id={`queue-confirm-${i.tableId}`}
            className="queue-confirm"
            data-testid={`queue-confirm-${i.tableId}`}
            role="region"
            aria-label={`Confirm leaving Table ${shortId}`}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault();
                setConfirmingId(null);
                setLeaveError(null);
              }
            }}
          >
            <p className="queue-confirm-copy">
              {isLocal(i.tableId) ? 'This deletes the game.' : 'Leaving gives your seat to a bot. Removing keeps the seat, but this device forgets it.'}
            </p>
            {rowError && (
              <p className="queue-confirm-error" role="alert" data-testid={`queue-error-${i.tableId}`}>
                {rowError}
              </p>
            )}
            <div className="queue-confirm-actions">
              <button
                type="button"
                className="danger queue-btn"
                data-testid={`queue-leave-${i.tableId}`}
                aria-busy={isLeaving || undefined}
                disabled={isLeaving}
                onClick={() => void leaveAndRemove(i.tableId)}
              >
                Leave table
              </button>
              {!isLocal(i.tableId) && (
                <button
                  type="button"
                  className="secondary queue-btn"
                  data-testid={`queue-remove-local-${i.tableId}`}
                  disabled={isLeaving}
                  onClick={() => dismiss(i.tableId)}
                >
                  Remove from this device
                </button>
              )}
              <button
                type="button"
                className="quiet queue-btn"
                data-testid={`queue-cancel-${i.tableId}`}
                disabled={isLeaving}
                onClick={() => {
                  setConfirmingId(null);
                  setLeaveError(null);
                }}
              >
                Cancel
              </button>
            </div>
          </div>
        )}
      </li>
    );
  };

  return (
    <section className="card">
      <h1>Your turn</h1>
      <p className="queue-summary">{summary}</p>
      {activeItems.length > 0 && (
        <ul className="queue">
          {activeItems.map(renderRow)}
        </ul>
      )}
      {completedItems.length > 0 && (
        <details className="queue-completed" open data-testid="queue-completed">
          <summary className="queue-completed-summary">
            <span>Completed</span>
            <span className="queue-completed-count">{completedItems.length}</span>
          </summary>
          <ul className="queue">
            {completedItems.map(renderRow)}
          </ul>
        </details>
      )}
    </section>
  );
}

/** Whether this device can vibrate. Firefox says it can and never does, and a computer with only a mouse has nothing to shake. */
const vibrates = () => typeof navigator.vibrate === 'function' && matchMedia('(any-pointer: coarse)').matches && !/Firefox\//.test(navigator.userAgent);
/** One pulse of the chosen strength, felt as it is chosen. */
const SAMPLE_MS = { off: 0, light: 20, strong: 36 };

// AccessibilitySettingsHub, minimal (PRD §9, T-8): text size, animation speed, contrast and turn alerts, kept per device.
function Settings() {
  const [s, setS] = useState(settings);
  const prefs = preferences(s);
  useEffect(() => {
    const media = matchMedia('(prefers-reduced-motion: reduce)');
    const changed = () => dispatchEvent(new Event('bgc:settings'));
    const stored = (event: StorageEvent) => {
      if (event.key === 'bgc:settings') changed();
    };
    media.addEventListener('change', changed);
    window.addEventListener('storage', stored);
    return () => {
      media.removeEventListener('change', changed);
      window.removeEventListener('storage', stored);
    };
  }, []);
  const [warnLowTime, setWarnLowTime] = useState(pushWarnLowTime);
  const [notifHint, setNotifHint] = useState('');
  const [pushBusy, setPushBusy] = useState(false);
  const [pushSubscribed, setPushSubscribed] = useState(false);
  const [seatCount, setSeatCount] = useState(() => Object.keys(seats()).length);
  const [testAlertStatus, setTestAlertStatus] = useState('');
  const [open, setOpen] = useState(false);
  const detailsRef = useRef<HTMLDetailsElement>(null);
  const summaryRef = useRef<HTMLElement>(null);
  const pushSupport = getPushSupport();
  const notificationsOn = Boolean(s.notifications) && (typeof Notification === 'undefined' || Notification.permission === 'granted');

  useEffect(() => {
    const sync = () => setS(settings());
    const syncPrefs = () => setWarnLowTime(pushWarnLowTime());
    const onSeatSaved = (ev: Event) => {
      setSeatCount(Object.keys(seats()).length);
      const detail = (ev as CustomEvent<{ tableId?: string; token?: string }>).detail;
      if (detail?.tableId && detail?.token && settings().notifications && getPushSupport() === 'supported') {
        void syncSeatPushSubscription(detail.tableId, detail.token, { warnLowTime: pushWarnLowTime() }).then((ok) => {
          if (ok) setPushSubscribed(true);
        });
      }
    };
    const onSeatRemoved = (ev: Event) => {
      setSeatCount(Object.keys(seats()).length);
      const detail = (ev as CustomEvent<{ tableId?: string; token?: string }>).detail;
      if (detail?.tableId && detail?.token) {
        void removeSeatPushSubscription(detail.tableId, detail.token);
      }
    };
    window.addEventListener('bgc:settings', sync);
    window.addEventListener('bgc:push-prefs', syncPrefs);
    window.addEventListener('bgc:seat-saved', onSeatSaved);
    window.addEventListener('bgc:seat-removed', onSeatRemoved);
    return () => {
      window.removeEventListener('bgc:settings', sync);
      window.removeEventListener('bgc:push-prefs', syncPrefs);
      window.removeEventListener('bgc:seat-saved', onSeatSaved);
      window.removeEventListener('bgc:seat-removed', onSeatRemoved);
    };
  }, []);

  useEffect(() => {
    if (!notificationsOn || pushSupport !== 'supported') {
      setPushSubscribed(false);
      return;
    }
    let cancelled = false;
    void getExistingPushSubscription().then((existing) => {
      if (cancelled) return;
      if (existing) {
        setPushSubscribed(true);
        void syncAllSeatPushSubscriptions({ subscription: existing, warnLowTime });
      } else {
        void syncAllSeatPushSubscriptions({ warnLowTime }).then((res) => {
          if (!cancelled && res.subscription) setPushSubscribed(true);
        });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [notificationsOn, pushSupport, warnLowTime]);

  useEffect(() => {
    const display = displaySettings(s, matchMedia('(prefers-reduced-motion: reduce)').matches);
    applySettings(display);
    document.documentElement.dataset.motion = display.reducedMotion ? 'off' : motionToken(display.animationSpeed);
    document.documentElement.dataset.colorBlind = prefs.colorBlind;
    const cur = settings();
    if (JSON.stringify(cur) !== JSON.stringify(s)) saveSettings({ ...cur, ...s });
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
  const notifyPanel = () => {
    setOpen(Boolean(detailsRef.current?.open));
    setSeatCount(Object.keys(seats()).length);
    window.dispatchEvent(new Event('bgc:panel'));
  };
  const turnSoundOn = s.turnSound !== false;
  const shareTouchOn = s.shareTouch !== false;
  const toggleNotifications = async () => {
    setNotifHint('');
    setTestAlertStatus('');
    if (notificationsOn) {
      setPushBusy(true);
      try {
        await disablePushSubscriptions();
      } finally {
        setPushBusy(false);
        setPushSubscribed(false);
        setS((cur) => ({ ...cur, notifications: false }));
      }
      return;
    }
    setPushBusy(true);
    const { on, subscribed, hint } = await enableAlerts();
    setPushBusy(false);
    setNotifHint(hint);
    if (subscribed) setPushSubscribed(true);
    if (on) setS((cur) => ({ ...cur, notifications: true }));
  };
  const toggleWarnLowTime = (checked: boolean) => {
    setWarnLowTime(checked);
    setPushWarnLowTime(checked);
    if (notificationsOn && pushSupport === 'supported') {
      void syncAllSeatPushSubscriptions({ warnLowTime: checked });
    }
  };
  const handleTestAlert = async () => {
    setNotifHint('');
    setTestAlertStatus('Sending…');
    const res = await sendTestPushAlert();
    setTestAlertStatus(res.message);
    setTimeout(() => setTestAlertStatus((cur) => (cur === res.message ? '' : cur)), 2500);
  };
  const supportNotice = !notificationsOn && pushSupport !== 'supported' ? pushSupportMessage(pushSupport) : '';
  const activeStatusText = notificationsOn && pushSubscribed
    ? (seatCount > 0 ? `Active on this device for ${seatCount} ${seatCount === 1 ? 'table' : 'tables'}` : 'Active on this device')
    : '';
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
        <label>Viewer
          <select value={prefs.viewerMode} onChange={(e) => {
            const viewerMode = e.target.value as typeof prefs.viewerMode;
            setS({ ...s, viewerMode, graphics: viewerMode === 'compat' ? 'compatibility' : s.graphics === 'compatibility' ? 'auto' : s.graphics });
          }}>
            <option value="tactile">Tactile</option><option value="minimal">Minimal</option><option value="compat">Compatibility</option>
          </select>
        </label>
        <label>Animation speed
          <select value={motionToken(prefs.animationSpeed)} onChange={(e) => {
            const animationSpeed = speeds[e.target.selectedIndex];
            setS({ ...s, animationSpeed, motion: prefs.reducedMotion ? 'off' : motionOf(animationSpeed) });
          }}>
            {speeds.map(rate => <option key={rate} value={motionToken(rate)}>{rate === 'instant' ? 'Instant' : `${rate}×`}</option>)}
          </select>
        </label>
        <label className="settings-checkbox">
          <input type="checkbox" checked={prefs.skipOpponentReplays} onChange={e => setS({ ...s, skipOpponentReplays: e.target.checked })} />
          Skip opponent replays
        </label>
        <label className="settings-checkbox">
          <input type="checkbox" checked={prefs.reducedMotion} onChange={e => setS({ ...s, reducedMotion: e.target.checked, animationSpeed: prefs.animationSpeed, motion: e.target.checked ? 'off' : motionOf(prefs.animationSpeed) })} />
          Reduce motion
        </label>
        <label>Colour vision
          <select value={prefs.colorBlind} onChange={e => setS({ ...s, colorBlind: e.target.value as typeof prefs.colorBlind })}>
            <option value="off">Standard</option><option value="deutan">Deutan</option><option value="tritan">Tritan</option>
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
        {vibrates() && (
          <label>Vibration
            <select
              value={s.vibration ?? 'light'}
              onChange={(e) => {
                const vibration = e.target.value as NonNullable<Settings['vibration']>;
                navigator.vibrate(SAMPLE_MS[vibration]);
                setS({ ...s, vibration });
              }}
            >
              <option value="off">Off</option><option value="light">Light</option><option value="strong">Strong</option>
            </select>
          </label>
        )}
        {/* A table puts its game's Display here when the header has no room for it. */}
        <div id="settings-slot" className="slot" />
        <BlockedPlayers open={open} />
        <hr className="settings-divider" />
        <div className="settings-toggle">
          <div className="settings-toggle-copy">
            <span className="settings-toggle-label" id="setting-turn-sound-label">Turn sound</span>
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
            <span className="settings-toggle-label" id="setting-share-touch-label">Show my hand to others</span>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={shareTouchOn}
            aria-labelledby="setting-share-touch-label"
            className="toggle-switch"
            data-testid="setting-share-touch"
            onClick={() => setS((cur) => ({ ...cur, shareTouch: cur.shareTouch === false }))}
          >
            <span className="toggle-track" aria-hidden="true">
              <span className="toggle-thumb" />
            </span>
          </button>
        </div>
        <div className="settings-toggle">
          <div className="settings-toggle-copy">
            <span className="settings-toggle-label" id="setting-shakes-label">Others can shake my table</span>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={s.shakes !== false}
            aria-labelledby="setting-shakes-label"
            className="toggle-switch"
            data-testid="setting-shakes"
            onClick={() => setS((cur) => ({ ...cur, shakes: cur.shakes === false }))}
          >
            <span className="toggle-track" aria-hidden="true">
              <span className="toggle-thumb" />
            </span>
          </button>
        </div>
        <div className="settings-push-group">
          <div className="settings-toggle">
            <div className="settings-toggle-copy">
              <span className="settings-toggle-label" id="setting-notifications-label">Browser push alerts</span>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={notificationsOn}
              aria-labelledby="setting-notifications-label"
              aria-busy={pushBusy || undefined}
              disabled={pushBusy}
              className="toggle-switch"
              data-testid="setting-notifications"
              onClick={() => void toggleNotifications()}
            >
              <span className="toggle-track" aria-hidden="true">
                <span className="toggle-thumb" />
              </span>
            </button>
          </div>
          {activeStatusText && (
            <p className="settings-push-status" data-testid="push-active-status" role="status">
              <span className="settings-push-dot" aria-hidden="true" />
              {activeStatusText}
            </p>
          )}
          {notificationsOn && (
            <>
              <label className="settings-checkbox">
                <input
                  type="checkbox"
                  checked={warnLowTime}
                  data-testid="setting-warn-low-time"
                  onChange={(e) => toggleWarnLowTime(e.target.checked)}
                />
                <span>Warn before turn timeout (at 25% time left)</span>
              </label>
              <button
                type="button"
                className="secondary settings-test-btn"
                data-testid="send-test-alert"
                onClick={() => void handleTestAlert()}
              >
                {testAlertStatus || 'Send test alert'}
              </button>
            </>
          )}
          {(notifHint || supportNotice) && (
            <p className="settings-hint" role="status">{notifHint || supportNotice}</p>
          )}
        </div>
      </div>
    </details>
  );
}

const noArt = () => null;

/** The table shell. `apiBase` is where /api/v1 lives: this origin unless a host names another. data-bgc-shell marks
 * the root that High Contrast always reaches, whatever theme the host sets (ticket 70). */
export function Shell({ apiBase = '', gameArt = noArt, table = null, localPlay = false, moreGames, account = null }: {
  /** Who is signed in, on a platform with accounts. `checking` until the page knows. */
  account?: ShellAccount | 'checking' | null;
  apiBase?: string;
  /** Start a table for one person and bots on this device, where it plays with no connection. */
  localPlay?: boolean;
  /** The address of `Something else` on the end-of-game screen, for the people and the time the last game took. Without it there is no such link. */
  moreGames?: MoreGames;
  /** A picture of a game's table, by game id. It fills the stage until the game has drawn. */
  gameArt?: (gameId: string) => ReactNode;
  /** What `GET /api/v1/tables/:id` said about the table at this address, if the host asked while serving the page. The
   * invite card and the game then start at once; the shell still checks for changes. */
  table?: TableInfo | null;
}) {
  setApiBase(apiBase);
  setLocalPlay(localPlay);
  return (
    <GameArt value={gameArt}>
      <KnownTable value={table}>
        <div data-bgc-shell="" style={{ display: 'contents' }}>
          <AccountContext value={account}><MoreGamesLink value={moreGames ?? null}><App /></MoreGamesLink></AccountContext>
        </div>
      </KnownTable>
    </GameArt>
  );
}
