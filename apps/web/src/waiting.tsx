// Waiting for people at a table from "Play with people" (boardgamecommons#117): what a player can do meanwhile, and the line that keeps
// their seat and calls them back while they are at another table.
import { useEffect, useRef, useState } from 'react';
import type { Frame, LobbyState, ServerMessage } from '@boardgamecommons/core';
import { goToTable } from './local/games.ts';
import { enableAlerts, getPushSupport } from './push.ts';
import { api, hangUp, openSocket, removeSeat, saveSettings, seats, settings, startTable } from './store.ts';
import { playTurnChime } from './turn-clock.ts';

const KEY = 'bgc:waiting';
/** How long somebody waits before bots are offered. */
const BOTS_AFTER_MS = 60_000;

/** The table this tab waits at. Another tab may wait at its own. */
type Waiting = { tableId: string; since: number };
function waitingAt(): Waiting | null {
  try {
    const kept = JSON.parse(sessionStorage.getItem(KEY) ?? 'null');
    return typeof kept?.tableId === 'string' && typeof kept.since === 'number' ? kept : null;
  } catch {
    return null;
  }
}
function wait(at: Waiting | null) {
  try {
    if (at) sessionStorage.setItem(KEY, JSON.stringify(at));
    else sessionStorage.removeItem(KEY);
  } catch {} // the table still works; it just isn't followed from another one
}
export const stopWaiting = (tableId: string) => waitingAt()?.tableId === tableId && wait(null);

const seated = (lobby: LobbyState) => Object.keys(lobby.seatNames).length;

/** For the table itself: notes that this tab waits here, and says with a sound when the match starts. */
export function useWaitingHere(tableId: string, lobby: LobbyState | null, frame: Frame | null) {
  const waits = !!lobby?.pace && lobby.seat !== null;
  const waited = useRef(false);
  useEffect(() => {
    if (waits) {
      waited.current = true;
      if (waitingAt()?.tableId !== tableId) wait({ tableId, since: Date.now() });
    } else if (frame) {
      stopWaiting(tableId);
      if (waited.current) playTurnChime(settings());
      waited.current = false;
    }
  }, [waits, !!frame, tableId]);
}

/** What a player who waits can do. `onFill` is there for whoever runs the table. */
export function WaitingActions({ tableId, lobby, nickname, onFill, filling, onProblem }: {
  tableId: string;
  lobby: LobbyState;
  nickname: string;
  onFill?: () => void;
  filling: boolean;
  onProblem: (message: string) => void;
}) {
  const [offerBots, setOfferBots] = useState(false);
  const [starting, setStarting] = useState(false);
  const [alerts, setAlerts] = useState<'off' | 'asking' | 'on'>(() => (settings().notifications ? 'on' : 'off'));
  const link = seats()[tableId]?.link;
  useEffect(() => {
    const timer = setTimeout(() => setOfferBots(true), Math.max(0, (waitingAt()?.since ?? Date.now()) + BOTS_AFTER_MS - Date.now()));
    return () => clearTimeout(timer);
  }, [tableId]);
  const practise = async () => {
    setStarting(true);
    const r = await startTable(link!, lobby.seats.length, lobby.seats.slice(1).map((_, i) => i + 1), nickname || 'You', undefined, undefined, 'private', undefined, { remember: false });
    if (!('error' in r)) return goToTable(r.tableId);
    setStarting(false);
    onProblem(r.error);
  };
  const alertMe = async () => {
    setAlerts('asking');
    const { on, hint } = await enableAlerts();
    if (on) saveSettings({ ...settings(), notifications: true });
    setAlerts(on ? 'on' : 'off');
    if (hint) onProblem(hint);
  };
  return (
    <>
      {link && (
        <button type="button" className="primary" data-testid="practise" aria-busy={starting || undefined} disabled={starting} onClick={practise}>
          {starting ? 'Starting…' : 'Practise with bots'}
        </button>
      )}
      {alerts === 'on' ? <span className="lobby-badge" data-testid="alerts-on" role="status">Alerts on</span> : getPushSupport() === 'supported' && (
        <button type="button" className="secondary" data-testid="alert-me" aria-busy={alerts === 'asking' || undefined} disabled={alerts === 'asking'} onClick={alertMe}>Alert me</button>
      )}
      {onFill && offerBots && (
        <button type="button" className="secondary" data-testid="start-with-bots" aria-busy={filling || undefined} disabled={filling} onClick={onFill}>
          {filling ? 'Starting…' : 'Fill with bots'}
        </button>
      )}
    </>
  );
}

/** While this tab is anywhere but the table it waits at: keeps the seat, says who is there, and calls the player when the match starts. */
export function WaitingElsewhere({ here }: { here: string | null }) {
  const [at] = useState(() => {
    const kept = waitingAt();
    return kept && kept.tableId !== here && seats()[kept.tableId] ? { ...kept, ...seats()[kept.tableId] } : null;
  });
  const [lobby, setLobby] = useState<LobbyState | null>(null);
  const [state, setState] = useState<'waiting' | 'started' | 'lost' | 'gone'>('waiting');
  useEffect(() => {
    if (!at) return;
    let ws: ReturnType<typeof openSocket>;
    let timer: ReturnType<typeof setTimeout>;
    let delay = 500;
    let started = false;
    let over = false;
    const end = (as: 'lost' | 'gone') => {
      over = true;
      stopWaiting(at.tableId);
      setState(as);
    };
    // Once the match has started this page is not the table, so the room must not take the player to be there.
    const say = () => ws.readyState === WebSocket.OPEN && ws.send(JSON.stringify({ t: 'presence', status: started || document.hidden ? 'away' : 'here' }));
    const open = () => {
      ws = openSocket(at.tableId, at.token);
      let opened = false;
      ws.onopen = () => {
        opened = true;
        delay = 500;
        say();
      };
      ws.onmessage = (e) => {
        const m = JSON.parse(e.data) as ServerMessage;
        if (m.t === 'lobby') setLobby(m.lobby);
        else if (m.t === 'frame') {
          if (m.frame.outcome) return end('gone');
          if (started) return;
          started = true;
          setState('started');
          say();
          playTurnChime(settings());
        } else if (m.t === 'revoked') {
          if (m.kind === 'released') removeSeat(at.tableId);
          end('lost');
        }
      };
      ws.onclose = () => {
        if (over) return;
        const again = () => {
          if (!over) timer = setTimeout(open, delay);
          delay = Math.min(delay * 2, 8000);
        };
        if (opened) return again();
        // A refused connection looks like a lost network, so ask which it was.
        void api('GET', `/tables/${at.tableId}`, undefined, { authorization: `Bearer ${at.token}` }).then((t) => (over ? undefined : t.seat === null || t.status === 404 || t.revoked ? end('lost') : again()));
      };
    };
    open();
    document.addEventListener('visibilitychange', say);
    return () => {
      over = true;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', say);
      hangUp(ws);
    };
  }, [at]);
  if (!at || state === 'gone') return null;
  const game = at.game ?? 'Your table';
  return (
    <div className="waiting-bar" data-testid="waiting-bar" data-state={state} role="status">
      <span className="waiting-bar-text">
        {state === 'started' ? `${game} has started`
          : state === 'lost' ? `${game}: your seat was given up`
          : !lobby ? game
          : seated(lobby) < 2 ? `${game}: nobody else yet`
          : `${game}: ${seated(lobby)} of ${lobby.seats.length} seated`}
      </span>
      {state === 'lost'
        ? <button type="button" className="quiet" onClick={() => setState('gone')}>Dismiss</button>
        : <a className={`btn ${state === 'started' ? 'primary' : 'quiet'}`} data-testid="waiting-bar-go" href={`/t/${at.tableId}`}>{state === 'started' ? 'Play now' : 'Back to table'}</a>}
    </div>
  );
}
