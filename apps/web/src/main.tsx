// The Board Game Commons platform shell (PRD §9): join, game landing, Your-turn queue, settings. Pages are full loads;
// the only client state worth keeping across them is the seat tokens in store.ts.
import { useEffect, useState, type FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { applySettings, type Frame, type ServerMessage, type Settings } from '@boardgamecommons/core';
import { api, lastNickname, saveSeat, saveSettings, seats, settings, startTable, wsUrl } from './store.ts';
import { Dashboard } from './dashboard.tsx';
import { SharedBallot } from './shared-ballot.tsx';
import { Invite, Table } from './table.tsx';

function App() {
  const path = location.pathname;
  let m: RegExpMatchArray | null;
  const page = (m = path.match(/^\/t\/([^/]+)/)) ? (new URLSearchParams(location.search).has('shared') ? <SharedTablePage tableId={m[1]} /> : <TablePage tableId={m[1]} />)
    : (m = path.match(/^\/g\/([^/]+)\/dashboard/)) ? <Dashboard linkToken={m[1]} />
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
  return (
    <section className="card">
      <h1>Board Game Commons</h1>
      <p>Open a game link or a table invite to play. Tables you have joined on this device wait in your queue.</p>
      <a className="btn primary" href="/queue">Open your queue</a>
    </section>
  );
}

function TablePage({ tableId }: { tableId: string }) {
  const [seat, setSeat] = useState(() => seats()[tableId]);
  return seat ? <Table tableId={tableId} token={seat.token} nickname={seat.nickname} /> : <Join tableId={tableId} onSeated={setSeat} />;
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
          <button className="primary" data-testid="join" disabled={busy}>Take a seat</button>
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
  const showPublic = () => setMode({ kind: 'public' });

  if (mode.kind === 'join') {
    return <>
      <Join tableId={tableId} shared onSeated={seat => {
        const all = [...localSeats, seat];
        setLocalSeats(all);
        try { sessionStorage.setItem(storageKey, JSON.stringify(all)); } catch {}
        setMode({ kind: 'covered', seat });
      }} />
      <button type="button" onClick={showPublic}>Return to public table</button>
    </>;
  }
  if (mode.kind === 'choose') {
    return <section className="card form">
      <h1>Who has the device?</h1>
      {localSeats.map(seat => (
        <button key={seat.token} onClick={() => setMode({ kind: 'covered', seat })}>{seat.nickname}</button>
      ))}
      <button className="primary" onClick={() => setMode({ kind: 'join' })}>Add a seat on this device</button>
      <button onClick={showPublic}>Return to public table</button>
    </section>;
  }
  if (mode.kind === 'covered') {
    return <section className="card form">
      <h1>Pass to {mode.seat.nickname}</h1>
      <p>Hand over the device before opening the private seat.</p>
      <button className="primary" autoFocus onClick={() => setMode({ kind: 'private', seat: mode.seat })}>Open my seat</button>
      <button onClick={showPublic}>Return to public table</button>
    </section>;
  }

  const current = mode.kind === 'private' ? mode.seat : null;
  return <Table
    key={current?.token ?? 'public'} tableId={tableId} token={current?.token ?? null}
    nickname={current?.nickname ?? ''} shared
    sharedAction={frame => current ? (
      <button onClick={showPublic}>Seal &amp; show public table</button>
    ) : (
      <>
        <button onClick={() => setMode({ kind: 'choose' })}>Choose private seat</button>
        {frame?.tableBallot && <SharedBallot key={frame.tableBallot.key} tableId={tableId} frame={frame} seats={localSeats} />}
      </>
    )}
  />;
}

function Landing({ linkToken }: { linkToken: string }) {
  const [nickname, setNickname] = useState(lastNickname);
  const [game, setGame] = useState<{ name: string; minSeats: number; maxSeats: number } | null>(null);
  const [players, setPlayers] = useState(0);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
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
    const r = await startTable(linkToken, players, Array.from({ length: players - 1 }, (_, i) => i + 1), nickname.trim());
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
        <button className="primary" disabled={busy || !game}>Start table</button>
      </form>
      {error && <p className="msg" data-testid="message" role="alert">{error}</p>}
    </section>
  );
}

type Item = { tableId: string; yourTurn: boolean; game: string; status: string; rank: number };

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
      finish({ yourTurn: yours, game, status: f.outcome ? 'Finished' : yours ? 'Your turn' : 'Waiting for others', rank: yours ? 0 : f.outcome ? 2 : 1 });
    };
  });
}

function Queue() {
  const [items, setItems] = useState<Item[] | null>(null);
  useEffect(() => {
    Promise.all(Object.entries(seats()).map(([id, s]) => peek(id, s.token))).then((all) => setItems(all.sort((a, b) => a.rank - b.rank)));
  }, []);
  const waiting = items?.filter((i) => i.yourTurn).length ?? 0;
  return (
    <section className="card">
      <h1>Your turn</h1>
      {!items ? <p>Checking your tables…</p>
        : !items.length ? <p>You have no tables on this device yet. Open a game link or an invite to join one.</p>
        : <p>{waiting ? `${waiting} ${waiting === 1 ? 'table waits' : 'tables wait'} on you.` : 'Nothing waits on you right now.'}</p>}
      <ul className="queue">
        {items?.map((i) => (
          <li key={i.tableId}>
            <a href={`/t/${i.tableId}`} data-testid="queue-item" data-table-id={i.tableId} data-your-turn={String(i.yourTurn)} className={i.yourTurn ? 'mine' : ''}>
              <span className="game">{i.game}</span>
              <span>Table {i.tableId.slice(0, 6)}</span>
              <span className="status">{i.status}</span>
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}

// AccessibilitySettingsHub, minimal (PRD §9, T-8): text size and animation speed, kept per device.
function Settings() {
  const [s, setS] = useState(settings);
  useEffect(() => {
    applySettings(s);
    saveSettings(s);
  }, [s]);
  return (
    <details className="settings">
      <summary aria-label="Settings" title="Settings">
        <svg className="icon" viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="10" cy="10" r="3" />
          <path d="M10 2.5v2M10 15.5v2M3.5 6.25l1.73 1M14.77 12.75l1.73 1M3.5 13.75l1.73-1M14.77 7.25l1.73-1" />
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
      </div>
    </details>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
