import { displaySettings, motionToken } from './preferences.ts';
// A seated table: one WebSocket per seat, the game frame in a sandboxed iframe, and the platform's
// TurnPhaseBanner, seats, ActionBar (confirm, UndoConfirmGuard, rematch), ActionLog and invite (PRD §9).
// The table fills the viewport and never scrolls (ADR 0005 (b)5); seats, moves and invite live in a drawer.
import { createContext, lazy, Suspense, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent, type ReactNode, type SyntheticEvent } from 'react';
import { createPortal } from 'react-dom';
import { withNames, CHAT_HISTORY_LIMIT, CHAT_MAX_LENGTH, HOST_PROTOCOL_VERSIONS, INIT, SEAT_SHAPES, agreeProtocol, figureOf, legalIndex, type ChangedOption, type ChatMessage, type ChatSettings, type FigureId, type ClientMessage, type Frame, type GameEvent, type HandShown, type HudInfo, type HudTool, type Init, type Json, type LobbyState, type Platform, type ReactionEvent, type ReactionId, type ServerMessage, type ToFrame, type ToGame, type ToHands, type ToShell } from '@boardgamecommons/core';
import { readHand, type Session } from '@boardgamecommons/core/room';
import { goToTable } from './local/games.ts';
import { tryReplay, isLesson, isLocal, practiceOrigin, serveGame, shortId, type TableSocket } from './local/room.ts';
import { SEAT_LOST, api, apiUrl, asTester, hangUp, isStorageFailed, joinTable, moveHotSeats, myFigure, openSocket, rememberFigure, removeSeat, saveSettings, seatLost, settings, updateSeatMeta, type ApiError } from './store.ts';
import { ABSENCE_WORDS, useAbsence, type Absent } from './absence.ts';
import { arrivalTitle } from './arrival.tsx';
import { isCapError, RecoveryPanel } from './recovery.tsx';
import { computeSkewMs, formatCountdown, formatTurnDuration, isLowTime, notifyTurn, playTurnChime, remainingTurnMs } from './turn-clock.ts';
import { inviteAvailability, type TableSeatInfo } from './seats.ts';
import { useBackCloses } from './back.ts';
import { onFrame, onKeep, posted, type Picked } from './pick.ts';
import { createPace, type Pace } from './pace.ts';
import { useGestures } from './gestures.ts';
import { mergeFrameMessage, mergeSpectatorFrame, shouldAckMove } from './frame-sync.ts';
import { describe } from './log.ts';
import { useSeatColours } from './seat-colours.ts';
import { FigureChoice, SeatFigure } from './seat-figure.tsx';
import { TurningPoints, useStory } from './end-story.tsx';
import { GameFrame } from './game-frame.tsx';
import { buildStandings, computeMatchResult, formatDuration, levelLabel, outcomeLabel, sideResult } from './match-summary.ts';
import type { RuleSectionId } from './rules.ts';
import { liveTurnPhaseBadge } from './turn-phase.ts';
import { useRules } from './use-rules.tsx';
import { useModalIsolation } from './modal-shell.tsx';
import { Tablist, TabPanel, type TabItem } from './tablist.tsx';
import { WaitingActions, stopWaiting, useWaitingHere } from './waiting.tsx';
import { inlineToolAriaLabel } from './tool-label.ts';
import { splitStatus } from './turn-status.ts';
import { ChangedOptions, optionsText } from './options.tsx';
import { useVoiceKit } from './use-voice.ts';
import { loadNote, noteIn, offersVoice, sendNote } from './voice/wire.ts';
import { ChatSwitches, PersonActions, PersonName, ReportButton, usePeople } from './people.tsx';
import type { ReplaySpeed } from './replay-bar.tsx';
import { MOVE_LOG_PAGE_SIZE, queryMoveLog, type LogSortOrder, type PublicLogEntry } from './move-log.ts';

const liveSettings = () => displaySettings(settings(), matchMedia('(prefers-reduced-motion: reduce)').matches);

const LessonPanel = lazy(() => import('./lesson.tsx').then(m => ({ default: m.LessonPanel })));
const ReplayBar = lazy(() => import('./replay-bar.tsx').then(m => ({ default: m.ReplayBar })));

function BackToLesson({ tableId }: { tableId: string }) {
  const [source, setSource] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    void practiceOrigin(tableId).then(id => { if (active) setSource(id); }, () => {});
    return () => { active = false; };
  }, [tableId]);
  return source ? <a className="btn secondary lesson-return" href={`/t/${source}`} data-testid="lesson-return">Back to the lesson</a> : null;
}

/** A table takes five changes of figure in ten seconds, so a player trying them all sends only the latest, this far apart. */
const FIGURE_GAP_MS = 2200;

const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
const REACTION_TOAST_MS = 3000;
/** A game's own words beside the rules' reason stay a sentence. */
const ABOUT_MAX = 160;
/** The room drops a seat's presence past 6 changes in 5 seconds. */
const BACK_EVERY_MS = 2000;
const CHAT_MUTE_STORAGE_KEY = 'bgc:chat-muted';

const QUICK_REACTIONS: readonly { id: ReactionId; label: string; phrase: string; tone?: 'warn' }[] = [
  { id: 'thumbs-up', label: 'Thumbs up', phrase: 'thumbs up' },
  { id: 'suspicious', label: 'Suspicious eyes', phrase: 'suspicious eyes' },
  { id: 'clap', label: 'Clap', phrase: 'clap' },
  { id: 'laugh', label: 'Laugh', phrase: 'laugh' },
  { id: 'shrug', label: 'Shrug', phrase: 'shrug' },
  { id: 'alert', label: 'Alert', phrase: 'alert', tone: 'warn' },
];

const REACTION_BY_ID = Object.fromEntries(QUICK_REACTIONS.map((r) => [r.id, r])) as Record<ReactionId, (typeof QUICK_REACTIONS)[number]>;

function readSessionMute(): boolean {
  try {
    return sessionStorage.getItem(CHAT_MUTE_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

function writeSessionMute(muted: boolean) {
  try {
    sessionStorage.setItem(CHAT_MUTE_STORAGE_KEY, muted ? '1' : '0');
  } catch {}
}

function formatChatTime(ts: number): string {
  return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
}

/** What a room means when it sends no chat settings. */
const USUAL_CHAT: ChatSettings = { filter: true, filterLocked: false, reactionsOnly: false };

/** How long a connection may say nothing after the page asks, before another is opened. */
const SILENT_MS = 2500;
/** The longest the result waits for the table to finish showing the last moves. */
const SHOWN_MS = 15_000;

/** The seat's live frame. A move stays unacknowledged until the log shows it or the server refuses it,
 * and is resent with the same clientMoveId on every reconnect; the room applies an id once (T-5). */
function useSeat(
  tableId: string,
  token: string | null,
  handlers?: { onChat?: (msg: ChatMessage) => void; onReaction?: (event: ReactionEvent) => void; onHand?: (seat: string, hand: HandShown) => void; onRest?: (m: Extract<ServerMessage, { t: 'rest' }>) => void; onChatRefused?: (id: string) => void; onLost?: () => Promise<boolean> },
) {
  const [frame, setFrame] = useState<Frame | null>(null);
  const [moreToCome, setMoreToCome] = useState(false);
  const [lobby, setLobby] = useState<LobbyState | null>(null);
  const [skewMs, setSkewMs] = useState(0);
  const [message, setMessage] = useState('');
  const [chatError, setChatError] = useState('');
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [chatSettings, setChatSettings] = useState(USUAL_CHAT);
  const [revoked, setRevoked] = useState('');
  const [revokedKind, setRevokedKind] = useState<'withdrawn' | 'bot_takeover' | 'released' | 'closed' | null>(null);
  const [rematch, setRematch] = useState<{ tableId: string; initiatedBy: string; swapped?: boolean } | null>(null);
  const [online, setOnline] = useState(true);
  const [absent, setAbsent] = useState<Absent>({});
  const [busy, setBusy] = useState(false);
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;
  /** What the game says about the thing a player last tried. It follows the rules' reason when they refuse it. */
  const tried = useRef<{ id: string; about: string } | null>(null);
  // `frame` here is the newest the room has sent. The one on show may be a few bot moves behind it.
  const s = useRef({ ws: null as TableSocket | null, unacked: null as null | { msg: ClientMessage & { t: 'move' }; seq: number }, frame: null as Frame | null, shown: null as Frame | null, skewMs: 0, canCatchUp: false });
  const pace = useRef<Pace>(null);
  pace.current ??= createPace({
    show: (next, more) => {
      s.current.shown = next;
      setFrame(next);
      setMoreToCome(more);
    },
    watching: () => s.current.canCatchUp && !document.hidden,
    speed: () => {
      const s = liveSettings();
      return s.skipOpponentReplays || s.motion === 'off' || s.animationSpeed === 'instant' ? 'off' : s.animationSpeed;
    },
    skewMs: () => s.current.skewMs,
  });
  /** Shows the newest frame now, and returns it. */
  const catchUp = useCallback(() => {
    pace.current!.catchUp();
    return s.current.frame;
  }, []);
  /** A game from an older Kit can't say that the player wants to act, so its moves never wait. */
  const setCanCatchUp = useCallback((can: boolean) => {
    s.current.canCatchUp = can;
    if (!can) pace.current!.catchUp();
  }, []);
  /** For what is only true now, such as where a finger is. It is never kept to send later, and it leaves the notice on screen alone. */
  const tell = useCallback((msg: ClientMessage) => {
    if (token !== null && !isLocal(tableId) && s.current.ws?.readyState === WebSocket.OPEN) s.current.ws.send(JSON.stringify(msg));
  }, [tableId, token]);
  const said = useRef({ status: 'here' as 'here' | 'away', back: 0, timer: undefined as ReturnType<typeof setTimeout> | undefined });
  /** Away is said at once, because a phone may stop a hidden page. Being back waits its turn, so flicking between pages never floods the room. */
  const sayPresence = useCallback(() => {
    const last = said.current;
    clearTimeout(last.timer);
    const status = document.hidden ? 'away' : 'here';
    if (status === last.status) return;
    const wait = status === 'here' ? last.back + BACK_EVERY_MS - Date.now() : 0;
    if (wait > 0) return void (last.timer = setTimeout(sayPresence, wait));
    last.status = status;
    if (status === 'here') last.back = Date.now();
    tell({ t: 'presence', status });
  }, [tell]);
  useEffect(() => () => clearTimeout(said.current.timer), []);
  const isBehind = (on: Frame | null) => on !== null && on.seq !== s.current.frame?.seq;
  useEffect(() => {
    const hidden = () => {
      if (document.hidden) pace.current!.catchUp();
      sayPresence();
    };
    document.addEventListener('visibilitychange', hidden);
    return () => document.removeEventListener('visibilitychange', hidden);
  }, [sayPresence]);

  useEffect(() => {
    setRematch(null);
    setRevoked('');
    setRevokedKind(null);
    let stopped = false;
    setChatMessages([]);
    setChatSettings(USUAL_CHAT);
    setChatError('');
    const st = s.current;
    let delay = 250;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let check: ReturnType<typeof setTimeout> | undefined;
    let heard = 0;
    const ack = () => {
      st.unacked = null;
      setBusy(false);
    };
    const open = () => {
      timer = undefined;
      const ws = openSocket(tableId, token);
      st.ws = ws;
      let opened = false;
      ws.onopen = () => {
        opened = true;
        delay = 250;
        setOnline(true);
        setChatSettings(USUAL_CHAT); // the room says so next if they are not
        setAbsent({}); // and who is absent, if anybody is
        said.current.status = 'here'; // what the room takes a new connection to be
        sayPresence();
        if (st.unacked) ws.send(JSON.stringify(st.unacked.msg));
      };
      ws.onmessage = (e) => {
        heard = Date.now();
        const m = JSON.parse(e.data) as ServerMessage;
        if (m.t === 'lobby') {
          st.frame = null;
          pace.current!.replace(null);
          setLobby(m.lobby);
        } else if (m.t === 'frame') {
          setLobby(null);
          // A move dropped because this player had already moved, here or on another device, is over too.
          if (shouldAckMove(st.unacked, m.frame) || (m.dropped !== undefined && m.dropped === st.unacked?.msg.clientMoveId)) ack();
          if (typeof m.frame.serverNowMs === 'number') setSkewMs((st.skewMs = computeSkewMs(m.frame.serverNowMs)));
          const merged = mergeFrameMessage(st.frame, m);
          if (merged.resync) {
            if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ t: 'sync' }));
            return;
          }
          st.frame = merged.frame;
          if (m.logFromSeq === undefined || !merged.frame) pace.current!.replace(merged.frame);
          else pace.current!.add(merged.frame);
        } else if (m.t === 'chat-history') {
          setChatMessages(m.messages.slice(-CHAT_HISTORY_LIMIT));
        } else if (m.t === 'chat-settings') {
          setChatSettings(m.settings);
        } else if (m.t === 'chat') {
          setChatMessages((prev) => (prev.some((x) => x.id === m.message.id) ? prev : [...prev, m.message].slice(-CHAT_HISTORY_LIMIT)));
          handlersRef.current?.onChat?.(m.message);
        } else if (m.t === 'reaction') {
          handlersRef.current?.onReaction?.(m.event);
        } else if (m.t === 'hand') {
          handlersRef.current?.onHand?.(m.seat, m.hand);
        } else if (m.t === 'rest') {
          handlersRef.current?.onRest?.(m);
        } else if (m.t === 'presence') {
          setAbsent(m.absent);
        } else if (m.t === 'error') {
          if (st.unacked && st.unacked.msg.clientMoveId === m.clientMoveId) ack();
          if (m.clientMessageId) {
            setChatError(m.error);
            handlersRef.current?.onChatRefused?.(m.clientMessageId);
          } else setMessage(m.clientMoveId && tried.current?.id === m.clientMoveId ? `${m.error} ${tried.current.about}` : m.error);
        } else if (m.t === 'revoked') {
          stopped = true;
          setRevoked(m.reason);
          // Without a kind the table itself is gone, as when an old one is deleted, and the reason says why.
          setRevokedKind(m.kind ?? 'closed');
        } else if (m.t === 'rematch') {
          setRematch({ tableId: m.tableId, initiatedBy: m.initiatedBy, swapped: !!m.swapped });
        }
      };
      ws.onclose = (ev) => {
        if (stopped || ev.code === 4410) return;
        setOnline(false);
        if (ev.code === 4403) {
          stopped = true;
          setMessage(ev.reason === 'signed-out' ? 'Your seat was closed in this browser.' : 'Your seat link was rotated on another device. Use a recovery link to rejoin.');
          return;
        }
        const again = () => {
          if (stopped) return;
          timer = setTimeout(open, delay);
          delay = Math.min(delay * 2, 4000);
        };
        // A refused upgrade looks like a dropped network from here, so ask before trying for ever.
        if (opened || token === null) return again();
        void seatLost(tableId, token).then(async (lost) => {
          if (stopped || !lost) return again();
          // A signed-in player may still hold the seat, only not with this token. A new one starts this over.
          if ((await handlersRef.current?.onLost?.()) || stopped) return;
          stopped = true;
          setRevoked(SEAT_LOST);
          setRevokedKind('bot_takeover');
        });
      };
    };
    open();
    const openNow = () => {
      clearTimeout(timer);
      delay = 250;
      open();
    };
    /** The page is looked at again, or the network is back. A phone that slept can hold a connection that died without a word, so ask on it, and
     * open another if nothing answers. */
    const wake = () => {
      if (stopped || document.hidden || isLocal(tableId)) return;
      if (timer !== undefined) return openNow();
      const ws = st.ws!;
      // A try is under way, perhaps on the network that has just gone. If it fails, the next one must not wait out the long pause.
      if (ws.readyState !== WebSocket.OPEN) return void (delay = 250);
      const asked = Date.now();
      ws.send(JSON.stringify({ t: 'sync' }));
      clearTimeout(check);
      check = setTimeout(() => {
        if (stopped || heard >= asked || st.ws !== ws || ws.readyState !== WebSocket.OPEN) return;
        hangUp(ws);
        setOnline(false);
        openNow();
      }, SILENT_MS);
    };
    document.addEventListener('visibilitychange', wake);
    window.addEventListener('online', wake);
    return () => {
      stopped = true;
      document.removeEventListener('visibilitychange', wake);
      window.removeEventListener('online', wake);
      clearTimeout(timer);
      clearTimeout(check);
      pace.current!.stop();
      if (st.ws) hangUp(st.ws);
    };
  }, [tableId, token]);

  const send = useCallback((msg: ClientMessage) => {
    if (token === null && msg.t !== 'sync') return;
    const st = s.current;
    if (msg.t === 'chat') setChatError('');
    else setMessage('');
    if (msg.t === 'move' || msg.t === 'undo') {
      // The board the player was looking at. The room drops this if they have since moved on another device (ADR 0009).
      if (st.shown?.rev !== undefined) msg = { ...msg, rev: st.shown.rev };
      pace.current!.catchUp();
    }
    if (msg.t === 'move') {
      st.unacked = { msg, seq: st.frame?.seq ?? 0 };
      setBusy(true);
    }
    if (st.ws?.readyState === WebSocket.OPEN) st.ws.send(JSON.stringify(msg));
  }, [token]);
  return { frame, lobby, skewMs, message, setMessage, chatMessages, chatSettings, chatError, setChatError, revoked, revokedKind, rematch, online, absent, busy, send, tell, catchUp, setCanCatchUp, isBehind, moreToCome, tried };
}

/** What the host says about a table: `GET /api/v1/tables/:id`. */
export type TableInfo = {
  tableId: string;
  versionId: string;
  gameName?: string | null;
  phase?: 'waiting' | 'live' | 'ended';
  /** Absent at a table strangers can find, and at its rematch. */
  linkToken?: string;
  frameUrl: string;
  /** The game's page itself, for a table on this device. It stands in for `frameUrl`. */
  page?: string;
  turnSeconds: number | null;
  /** What the table changed from the game's defaults. Absent from a host older than game options. */
  changedOptions?: ChangedOption[];
  /** Seats whose players this browser has blocked, each with its block's id. */
  blocked?: Record<string, string>;
  rematchTableId?: string | null;
  /** The start of the id of the table this is a rematch of. */
  rematchOf?: string | null;
  /** The games finished here and at the tables this is a rematch of. */
  session?: Session | null;
  openTableId?: string | null;
  revoked?: string | null;
  /** This browser's seat belongs to a signed-in player, who gets it back by signing in and not by a link. */
  linked?: true;
  seats: TableSeatInfo[];
  ended?: boolean;
  winners?: string[];
  scores?: Record<string, number> | null;
  moves?: number;
  endedAt?: number;
  durationMs?: number;
};

function ToolIcon({ icon }: { icon?: HudTool['icon'] }) {
  switch (icon) {
    case 'dossier':
      return (
        <svg className="btn-icon" viewBox="0 0 20 20" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <rect x="2.5" y="4.5" width="15" height="11" rx="2" />
          <path d="M3 5.5l7 5 7-5" />
        </svg>
      );
    case 'report':
      return (
        <svg className="btn-icon" viewBox="0 0 20 20" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M10 2.5l6 2.5v4.3c0 3.7-2.5 6.8-6 8-3.5-1.2-6-4.3-6-8V5l6-2.5z" />
        </svg>
      );
    case 'ledger':
      return (
        <svg className="btn-icon" viewBox="0 0 20 20" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <rect x="4" y="3" width="12" height="14" rx="2" />
          <path d="M7.5 7.5h5M7.5 10.5h5M7.5 13.5h3" />
        </svg>
      );
    case 'display':
      return (
        <svg className="btn-icon" viewBox="0 0 20 20" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <rect x="2.5" y="3.5" width="15" height="10.5" rx="2" />
          <path d="M7 17h6M10 14v3" />
        </svg>
      );
    default:
      return null;
  }
}

declare const __BGC_TEST_HOOKS__: boolean | undefined;

function ReactionIcon({ reaction }: { reaction: ReactionId }) {
  switch (reaction) {
    case 'thumbs-up':
      return (
        <svg className="btn-icon" viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M6.5 9.5V16.5H3.5V9.5H6.5Z" />
          <path d="M6.5 9.5L9.5 3.5C10.8 3.5 11.5 4.4 11.5 5.6V8H15.2C16.3 8 17.1 9 16.9 10.1L16 14.9C15.8 15.8 15 16.5 14 16.5H6.5" />
        </svg>
      );
    case 'suspicious':
      return (
        <svg className="btn-icon" viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M2.2 10C4.1 6.7 6.8 5 10 5C13.2 5 15.9 6.7 17.8 10C15.9 13.3 13.2 15 10 15C6.8 15 4.1 13.3 2.2 10Z" />
          <circle cx="10" cy="10" r="2.3" />
        </svg>
      );
    case 'clap':
      return (
        <svg className="btn-icon" viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M3.5 16.5L7.2 7.2L12.8 12.8L3.5 16.5Z" />
          <path d="M11 4.5L12 3M14.5 6.5L16.5 5.5M14 10L16 10.5" />
        </svg>
      );
    case 'laugh':
      return (
        <svg className="btn-icon" viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="10" cy="10" r="7.5" />
          <path d="M7 8.5H7.01M13 8.5H13.01" strokeWidth="2.2" />
          <path d="M6.8 11.5C7.4 13.3 8.6 14.2 10 14.2C11.4 14.2 12.6 13.3 13.2 11.5H6.8Z" />
        </svg>
      );
    case 'shrug':
      return (
        <svg className="btn-icon" viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="10" cy="10" r="7.5" />
          <path d="M8.1 7.8C8.3 6.7 9.1 6.1 10.1 6.1C11.2 6.1 12 6.8 12 7.8C12 8.7 11.4 9.1 10.7 9.6C10.2 9.9 10 10.3 10 11" />
          <circle cx="10" cy="13.7" r="0.6" fill="currentColor" />
        </svg>
      );
    case 'alert':
      return (
        <svg className="btn-icon" viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M10 3.2L17.4 16H2.6L10 3.2Z" />
          <path d="M10 8V11.5" />
          <circle cx="10" cy="13.9" r="0.6" fill="currentColor" />
        </svg>
      );
  }
}

/** The host's picture of a game, by game id. It stands in for the table until the game has drawn. */
export const GameArt = createContext<(gameId: string) => ReactNode>(() => null);

/** Where the end-of-game screen's `Something else` goes, after a table that has just finished. The shell has no games of its own to offer. */
export type MoreGames = (last: { gameId: string; players: number; durationMs: number | null }) => string;
export const MoreGamesLink = createContext<MoreGames | null>(null);

const getApi = (method: 'GET', path: string) => api(method, path);

/** The table a host had already looked up when it served the page, so nothing waits for a second look. */
export const KnownTable = createContext<TableInfo | null>(null);

/** `arrival` draws the invite card beside the table, from the table's own details. The game loads behind it in the frame
 * the player will use: a sandboxed frame shares no cache, so a second frame would download the game again. */
export function Table({ tableId, token, rematchToken, nickname, guest, sharedAction, shared, onTakeSeat, onGameName, onLost, arrival }: {
  arrival?: (info: TableInfo | null) => ReactNode;
  /** Asks the player's account for this seat again. True once there is a new token for it. */
  onLost?: () => Promise<boolean>;
  /** The seat stays out of the player's account, and so does its rematch. */
  guest?: boolean;
  tableId: string; token: string | null; rematchToken?: string | null; nickname: string; sharedAction?: (frame: Frame | null) => ReactNode; shared?: boolean; onTakeSeat?: () => void; onGameName?: (name: string) => void;
}) {
  const local = isLocal(tableId);
  const lesson = isLesson(tableId);
  const [drawerTab, setDrawerTab] = useState<'table' | 'chat' | 'rules' | 'report'>('table');
  const [unreadCount, setUnreadCount] = useState(0);
  const [chatMuted, setChatMuted] = useState<boolean>(() => readSessionMute());
  const [chatDraft, setChatDraft] = useState('');
  const draftRef = useRef('');
  draftRef.current = chatDraft;
  const [toTeam, setToTeam] = useState(false);
  const [reactionToast, setReactionToast] = useState<ReactionEvent | null>(null);
  const reactionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const chatFeedRef = useRef<HTMLDivElement>(null);
  const lastSent = useRef<{ id: string; text: string; toTeam: boolean } | null>(null);
  const handsOn = useRef(false);
  const gestures = useRef<ReturnType<typeof useGestures> | null>(null);
  const nudged = useRef<string | null>(null);
  const chatViewStateRef = useRef({ isHidden: (_seat: string): boolean => false, drawerOpen: false, drawerTab: 'table' as 'table' | 'chat' | 'rules' | 'report', chatMuted: false, mySeat: null as string | null, canReadChat: token !== null });

  const [voiceArrived, setVoiceArrived] = useState<ChatMessage[]>([]);
  useEffect(() => setVoiceArrived([]), [tableId]);

  const handleIncomingChat = useCallback((msg: ChatMessage) => {
    const st = chatViewStateRef.current;
    if (!st.canReadChat || st.isHidden(msg.seat)) return;
    if (!st.chatMuted && msg.seat !== st.mySeat && noteIn(msg)) setVoiceArrived((all) => [...all, msg].slice(-5));
    if (!(st.drawerOpen && st.drawerTab === 'chat') && msg.seat !== st.mySeat) {
      setUnreadCount((c) => c + 1);
    }
  }, []);

  const handleIncomingReaction = useCallback((event: ReactionEvent) => {
    if (chatViewStateRef.current.chatMuted || chatViewStateRef.current.isHidden(event.seat)) return;
    port.current?.postMessage({ t: 'reaction', seat: event.seat, reaction: event.reaction } satisfies ToHands);
    setReactionToast(event);
    if (reactionTimerRef.current) clearTimeout(reactionTimerRef.current);
    reactionTimerRef.current = setTimeout(() => {
      reactionTimerRef.current = null;
      setReactionToast(null);
    }, REACTION_TOAST_MS);
  }, []);

  useEffect(() => () => {
    if (reactionTimerRef.current) clearTimeout(reactionTimerRef.current);
  }, []);

  const { frame, lobby, skewMs, message, setMessage, chatMessages, chatSettings, chatError, setChatError, revoked, revokedKind, rematch: rematchEvent, online, absent, busy, send, tell, catchUp, setCanCatchUp, isBehind, moreToCome, tried } = useSeat(tableId, token, {
    onChat: handleIncomingChat,
    onReaction: handleIncomingReaction,
    onHand: (seat, hand) => {
      // Whoever shook it, and whatever this player lets reach them, the table now rests.
      gestures.current?.heard(seat, hand);
      if (!handsOn.current || (people.isHidden(seat) && (hand.t !== 'five' || people.isHidden(hand.with)))) return;
      if (!latest.current.showsGestures && (hand.t === 'shake' || hand.t === 'raise' || hand.t === 'five' || hand.t === 'nudge')) return;
      if (hand.t === 'shake' && seat !== latest.current.frame?.seat && settings().shakes === false) return;
      port.current?.postMessage({ t: 'hand', seat, hand } satisfies ToHands);
    },
    onRest: (m) => gestures.current?.refused(m, nudged.current),
    onLost,
    onChatRefused: (id) => { // back in the box, to change and send again
      if (lastSent.current?.id !== id || draftRef.current) return;
      setChatDraft(lastSent.current.text);
      setToTeam(lastSent.current.toTeam); // to those it was written for
    },
  });
  const away = useAbsence(absent);
  const known = useContext(KnownTable);
  const [info, setInfo] = useState<(TableInfo & { whatIf?: boolean }) | null>(known?.tableId === tableId ? known : null);
  const rawGame = (info?.versionId ?? frame?.version ?? lobby?.version)?.split('@')[0]?.trim();
  const gameTitle = info?.gameName?.trim() || (rawGame ? rawGame.split(/[-_]+/).filter(Boolean).map((p) => p[0].toUpperCase() + p.slice(1)).join(' ') : null);
  const people = usePeople(tableId, token, info?.blocked);
  const shownMessages = chatMessages.filter((m) => !people.isHidden(m.seat));
  const [openPerson, setOpenPerson] = useState<string | null>(null); // whose options are open: a seat in the list, or a message
  const [hiddenNotice, setHiddenNotice] = useState<{ seat: string; name: string; what: 'muted' | 'blocked' } | null>(null);
  const undoHideRef = useRef<HTMLButtonElement>(null);
  useEffect(() => undoHideRef.current?.focus(), [hiddenNotice]); // the button pressed went with the message it was on
  const [chatSwitchesOpen, setChatSwitchesOpen] = useState(false);
  const infoRef = useRef<TableInfo | null>(null);
  infoRef.current = info;
  const [loadError, setLoadError] = useState('');
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [retryingLoad, setRetryingLoad] = useState(false);
  const [rematchDismissed, setRematchDismissed] = useState(false);
  const [rematchBusy, setRematchBusy] = useState(false);
  const rematchLock = useRef(false);
  useEffect(() => {
    if (!gameTitle || !onGameName) return;
    onGameName(gameTitle);
  }, [gameTitle, onGameName]);
  const [picked, setPicked] = useState<Picked>(null);
  const [shownSeq, setShownSeq] = useState<number | null>(null); // the seq the game frame last drew
  const ready = shownSeq !== null; // the frame has a board to show: its code loading is not enough, and until then it is a blank page
  const [showsGestures, setShowsGestures] = useState(false);
  const [outdated, setOutdated] = useState(false); // the game speaks no Host protocol version this shell does
  const [drawer, setDrawer] = useState<boolean | null>(null); // null: open while seats are empty
  const [summaryDismissed, setSummaryDismissed] = useState(false);
  const [rated, setRated] = useState(false);
  const [activeRuleSection, setActiveRuleSection] = useState<RuleSectionId>('overview');
  const [content, setContent] = useState(0); // the game document's height, as the frame reports it
  const [hudInfo, setHudInfo] = useState<HudInfo | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [storageRestricted, setStorageRestricted] = useState(isStorageFailed);
  const [recovery, setRecovery] = useState<{ seat: string; label: string; url: string; code: string; copied: boolean } | null>(null);
  const [recoveryBusy, setRecoveryBusy] = useState<string | null>(null);
  const [recoveryError, setRecoveryError] = useState('');

  useEffect(() => {
    const sync = () => setStorageRestricted(isStorageFailed());
    window.addEventListener('bgc:storage', sync);
    return () => window.removeEventListener('bgc:storage', sync);
  }, []);

  const copyText = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      return false;
    }
  };

  const mintOwnSeatLink = async () => {
    if (!token) return;
    setRecoveryBusy('self');
    setRecoveryError('');
    const r = await api('POST', `/tables/${tableId}/reclaim-token`, { token });
    setRecoveryBusy(null);
    if (r.error) return setRecoveryError(r.error);
    const url = `${location.origin}/t/${encodeURIComponent(tableId)}?seat=${encodeURIComponent(r.reclaimToken)}`;
    const copied = await copyText(url);
    setRecovery({ seat: r.seat, label: nickname || 'your seat', url, code: r.code, copied });
  };

  const reissueSeatLink = async (targetSeat: string, label: string) => {
    if (!token) return;
    setRecoveryBusy(targetSeat);
    setRecoveryError('');
    const r = await api('POST', `/tables/${tableId}/seats/${encodeURIComponent(targetSeat)}/reissue`, { token });
    setRecoveryBusy(null);
    if (r.error) return setRecoveryError(r.error);
    const url = `${location.origin}/t/${encodeURIComponent(tableId)}?seat=${encodeURIComponent(r.reclaimToken)}`;
    const copied = await copyText(url);
    setRecovery({ seat: targetSeat, label, url, code: r.code, copied });
  };
  const [textPct, setTextPct] = useState(() => settings().text);
  const [leaveConfirm, setLeaveConfirm] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [leftTable, setLeftTable] = useState(false);
  const [leftBots, setLeftBots] = useState<string[] | null>(null);
  const [expelConfirm, setExpelConfirm] = useState<string | null>(null);
  const [expelling, setExpelling] = useState<string | null>(null);
  const [startingMatch, setStartingMatch] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [timeoutNotice, setTimeoutNotice] = useState('');
  // Searchable, filterable, paginated move log reading directly from the live frame.log.
  const [logQuery, setLogQuery] = useState('');
  const [logSeat, setLogSeat] = useState<string>('all');
  const [logOrder, setLogOrder] = useState<LogSortOrder>('newest');
  const [logVisibleCount, setLogVisibleCount] = useState(MOVE_LOG_PAGE_SIZE);
  const activeMoveRowRef = useRef<HTMLButtonElement | null>(null);

  // Post-match visual replay state (sandboxed frames from GET /api/v1/tables/:id/replay/frame + ReplayBar).
  const [branching, setBranching] = useState(false);
  const [replayMode, setReplayMode] = useState(false);
  const [replayLoading, setReplayLoading] = useState(false);
  const [replaySeeking, setReplaySeeking] = useState(false);
  const [replayStatus, setReplayStatus] = useState('');
  const [replayUnavailable, setReplayUnavailable] = useState<string | null>(null);
  const [replayFrame, setReplayFrame] = useState<Frame | null>(null);
  const [replayIndex, setReplayIndex] = useState(0);
  const [replayTotal, setReplayTotal] = useState(0);
  const [replayPlaying, setReplayPlaying] = useState(false);
  const [replaySpeed, setReplaySpeed] = useState<ReplaySpeed>(1);
  const replayFrameCacheRef = useRef<Map<number, Frame>>(new Map());
  const replaySeekReqRef = useRef(0);
  const replayIndexRef = useRef(0);
  replayIndexRef.current = replayIndex;
  const replayModeRef = useRef(false);
  replayModeRef.current = replayMode;

  const prevYourTurnRef = useRef<boolean | null>(null);
  const lowWarnedDeadlineRef = useRef<number | null>(null);
  const lastLogSeqRef = useRef<number | null>(null);
  const toolsTriggerRef = useRef<HTMLButtonElement>(null);
  const toolsMenuRef = useRef<HTMLDivElement>(null);
  const inlineToolRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const port = useRef<MessagePort | null>(null);
  useEffect(() => {
    if (typeof __BGC_TEST_HOOKS__ !== 'undefined' && __BGC_TEST_HOOKS__) {
      (window as any).__bgcToken = token;
      return () => { delete (window as any).__bgcToken; };
    }
  }, [token]);
  useEffect(() => () => {
    port.current?.close();
    replayFrameCacheRef.current.clear();
  }, []);
  useEffect(() => {
    const syncPanel = () => setSettingsOpen(Boolean(document.querySelector('details.settings[open], dialog[open]')));
    syncPanel();
    window.addEventListener('bgc:panel', syncPanel);
    return () => window.removeEventListener('bgc:panel', syncPanel);
  }, []);
  const invitedGame = arrival !== undefined ? info?.versionId.split('@')[0] : undefined;
  useEffect(() => {
    const onOpenHelp = (ev: Event) => {
      const detail = (ev as CustomEvent<{ tab?: 'rules' | 'report'; handled?: boolean; gameId?: string }>).detail;
      // An invited guest has no drawer yet: the rules open in the shell's own dialog, at the game they were invited to.
      if (invitedGame !== undefined) {
        if (detail) detail.gameId = invitedGame;
        return;
      }
      if (detail) detail.handled = true;
      drawerOpenerRef.current = document.activeElement as HTMLElement | null;
      setDrawerTab(detail?.tab === 'report' ? 'report' : 'rules');
      setDrawer(true);
    };
    window.addEventListener('bgc:open-help', onOpenHelp);
    return () => window.removeEventListener('bgc:open-help', onOpenHelp);
  }, [invitedGame]);

  // While moves are still being shown one at a time, the details wait for the last of them.
  const settledSeq = useRef(frame?.seq);
  if (!isBehind(frame)) settledSeq.current = frame?.seq;
  useEffect(() => {
    // Refetched on each move AND polled while open seats exist so nicknames & open-seat badges stay live before Move 1.
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const fetchInfo = async () => {
      // With the seat token, because the host tells only players where the rematch of a public table is.
      const seatToken = rematchToken ?? token;
      const r = await api('GET', `/tables/${tableId}`, undefined, { ...asTester(), ...(seatToken ? { authorization: `Bearer ${seatToken}` } : {}) });
      if (stopped) return;
      setRetryingLoad(false);
      if (r.error) {
        if (!infoRef.current) setLoadError(r.error);
        else setMessage(r.error);
      } else {
        setLoadError('');
        setInfo(r);
        if (!shared && token !== null && r.gameName) updateSeatMeta(tableId, { game: r.gameName });
        const open = (r.seats ?? []).filter((x: { bot: boolean; nickname: string | null }) => !x.bot && x.nickname === null).length;
        if (open > 0) timer = setTimeout(fetchInfo, 2000);
      }
    };
    void fetchInfo();
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
  }, [tableId, token, rematchToken, settledSeq.current, loadAttempt, setMessage]);

  // Full viewport (ADR 0005 (b)5): the game frame fills the play area and the page never scrolls. A game whose
  // document is taller than that area (one not yet laid out for the viewport) gets the old flow instead: the frame
  // grows to its content and the page scrolls, so nothing is ever cut off.
  const frameEl = useRef<HTMLIFrameElement>(null);
  const [flow, setFlow] = useState(false);
  // Frames can adopt the header on compact screens as well as in the roomier layouts.
  // Large text needs a wider header, so the turn buttons stay under the table for longer. A short window is a phone held sideways, not
  // an upright one with its keyboard open.
  const wideActions = useMedia(`(min-width: ${7.2 * textPct}px), (min-width: 480px) and (max-height: 500px)`);
  const frameConfirm = hudInfo?.actions === 'header-with-frame-confirm';
  const headerActions = hudInfo?.actions === 'header' || frameConfirm;
  // Game over drops the frame's header actions, so Rematch goes back to the thumb bar on compact portrait.
  const actionsUp = wideActions || (headerActions && !frame?.outcome);
  const roomy = useMedia('(min-width: 1024px) and (min-height: 600px)');
  const wideDrawer = useMedia('(min-width: 1024px)');
  const wideTools = useMedia('(min-width: 960px) and (min-height: 500px)');
  const inlineTools = wideTools && textPct <= 100;
  const waiting = lobby !== null && !frame;
  const arriving = arrival !== undefined;
  const docked = arriving || waiting || lesson; // a panel beside the table, not over it
  const fits = !flow || docked;
  // Before the first paint: an effect would show the panel in light colours, then fade it to the table's dark ones.
  useLayoutEffect(() => {
    document.documentElement.classList.toggle('immersive', fits);
    return () => document.documentElement.classList.remove('immersive');
  }, [fits]);
  const seatStyle = useSeatColours(frame?.seats, hudInfo?.seatColours, fits);
  // The card with the button a guest pressed is gone once they sit, so focus moves to what the table now says.
  const bannerRef = useRef<HTMLHeadingElement>(null);
  const wasArriving = useRef(arriving);
  useEffect(() => {
    if (wasArriving.current && !arriving) bannerRef.current?.focus({ preventScroll: true });
    wasArriving.current = arriving;
  }, [arriving]);
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const [settingsSlot, setSettingsSlot] = useState<HTMLElement | null>(null);
  useEffect(() => {
    setSlot(document.getElementById('top-slot'));
    setSettingsSlot(document.getElementById('settings-slot'));
  }, []);

  // A chosen move lapses with the frame it was chosen on, unless the game keeps it.
  useLayoutEffect(() => {
    if (frame) setPicked((was) => onFrame(was, frame));
  }, [frame]);
  const { pending, lapsed } = frame ? posted(onFrame(picked, frame), frame) : { pending: null };
  const ownSeat = token === null || shared ? null : (frame ?? lobby)?.seat ?? null;
  const figureSend = useRef({ next: 0, timer: 0 });
  const chooseFigure = (figure: FigureId) => {
    rememberFigure(figure);
    const at = figureSend.current;
    clearTimeout(at.timer);
    at.timer = window.setTimeout(() => {
      at.next = Date.now() + FIGURE_GAP_MS;
      send({ t: 'figure', figure });
    }, isLocal(tableId) ? 0 : Math.max(0, at.next - Date.now()));
  };
  useEffect(() => () => clearTimeout(figureSend.current.timer), []);
  // A rematch seats a player without asking, so the table may not know their figure yet. It is told once, on arrival: a figure that the table
  // drops later stays dropped. A device that people share has none of its own.
  const arrived = useRef(false);
  const missing = ownSeat !== null && !(frame ?? lobby)!.figures?.[ownSeat] && !(frame ?? lobby)!.bots.includes(ownSeat);
  useEffect(() => {
    if (ownSeat === null || arrived.current) return;
    arrived.current = true;
    const figure = myFigure();
    if (missing && figure) send({ t: 'figure', figure });
  }, [ownSeat, missing, send]);
  useWaitingHere(tableId, token === null ? null : lobby, frame);
  useEffect(() => {
    if (revokedKind !== 'released') return;
    removeSeat(tableId);
    stopWaiting(tableId);
  }, [revokedKind, tableId]);
  const lobbyOpenSeats = lobby ? lobby.seats.filter((s) => !lobby.bots.includes(s) && !lobby.seatNames[s]).length : 0;
  // The frame is newer than the table's details, which are fetched again after it: it already names whoever just joined.
  const openSeats = lobby ? lobbyOpenSeats
    : (info?.seats.filter((x) => !x.bot && x.nickname === null && !frame?.bots.includes(x.seat) && !frame?.seatNames?.[x.seat]).length ?? 0);
  // Open the drawer by default only at a live table with an empty seat; the lobby shows its own, and match end opens the summary modal instead.
  const drawerOpen = drawer ?? (!shared && Boolean(frame) && !arriving && openSeats > 0);
  const overlayDrawer = drawerOpen && !wideDrawer;
  const revokedReason = revoked || info?.revoked || '';
  // A finished game keeps its last board, if the page still has it.
  const closed = Boolean(revokedReason) && revokedKind !== 'bot_takeover' && !docked && !(frame?.outcome && ready);
  // The table is still showing how the last move went, such as discs sliding to rest.
  const sliding = hudInfo?.shownTo !== undefined && !!frame?.outcome && frame.seq > hudInfo.shownTo;
  const [tooSlow, setTooSlow] = useState(false);
  useEffect(() => {
    if (!sliding) return setTooSlow(false);
    // A game that never says it is done must not hide the result for good.
    const timer = setTimeout(() => setTooSlow(true), SHOWN_MS);
    return () => clearTimeout(timer);
  }, [sliding]);
  const unshown = moreToCome || (sliding && !tooSlow);
  const summaryOpen = Boolean(frame?.outcome && !unshown && !revokedReason && !summaryDismissed && !drawerOpen && !replayMode && !arriving && !lesson);
  chatViewStateRef.current = { isHidden: people.isHidden, drawerOpen, drawerTab, chatMuted, mySeat: frame?.seat ?? lobby?.seat ?? null, canReadChat: token !== null };
  useEffect(() => {
    if (token === null || (drawerOpen && drawerTab === 'chat')) setUnreadCount(0);
  }, [token, drawerOpen, drawerTab]);
  /** The newest message, also as the keyboard opens and leaves the messages less room. */
  const showNewest = () => {
    const feed = chatFeedRef.current;
    if (!feed) return;
    feed.scrollTop = feed.scrollHeight;
    const drawer = drawerRef.current!;
    if (document.activeElement?.closest('.chat-form')) drawer.scrollTop = drawer.scrollHeight;
  };
  useEffect(() => {
    if (!drawerOpen || drawerTab !== 'chat' || !chatFeedRef.current) return;
    const feed = chatFeedRef.current;
    showNewest();
    let atEnd = true;
    let size = '';
    const sizeNow = () => `${feed.clientWidth} ${feed.clientHeight}`;
    // A scroll heard after the room has shrunk, and before the observer says so, is not the player leaving the newest message.
    const scrolled = () => {
      if (sizeNow() === size) atEnd = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 8;
    };
    const resized = new ResizeObserver(() => {
      if (atEnd) showNewest();
      size = sizeNow();
    });
    feed.addEventListener('scroll', scrolled);
    resized.observe(feed);
    resized.observe(drawerRef.current!);
    return () => {
      feed.removeEventListener('scroll', scrolled);
      resized.disconnect();
    };
  }, [drawerOpen, drawerTab, shownMessages.length]);
  const toggleChatMute = () => {
    setChatMuted((prev) => {
      const next = !prev;
      writeSessionMute(next);
      if (next) {
        if (reactionTimerRef.current) {
          clearTimeout(reactionTimerRef.current);
          reactionTimerRef.current = null;
        }
        setReactionToast(null);
        setVoiceArrived([]);
      }
      return next;
    });
  };
  const submitChat = (e: FormEvent) => {
    e.preventDefault();
    const text = chatDraft.trim();
    if (!text || token === null) return;
    if (text.length > CHAT_MAX_LENGTH) {
      setChatError(`Chat messages must be ${CHAT_MAX_LENGTH} characters or fewer.`);
      return;
    }
    lastSent.current = { id: newId(), text, toTeam };
    send({ t: 'chat', text, clientMessageId: lastSent.current.id, ...(toTeam ? { to: 'team' as const } : {}) });
    setChatDraft('');
  };
  // A room that is still connecting hasn't said yet.
  const voice = useVoiceKit(local || shared || token === null ? false : chatSettings === USUAL_CHAT ? null : offersVoice(chatSettings));
  const loadVoice = useCallback((id: string) => loadNote(tableId, token!, id), [tableId, token]);
  const voiceTalk = useCallback((seat: string | null, level: number) => {
    const at = seat ?? chatViewStateRef.current.mySeat;
    if (at) port.current?.postMessage({ t: 'talk', seat: at, level } satisfies ToHands);
  }, []);
  const sendReaction = (reaction: ReactionId) => {
    if (token === null) return;
    send({ t: 'reaction', reaction });
  };
  const dismissReactionToast = () => {
    if (reactionTimerRef.current) {
      clearTimeout(reactionTimerRef.current);
      reactionTimerRef.current = null;
    }
    setReactionToast(null);
  };
  const shellPanelOpen = drawerOpen || settingsOpen || toolsOpen || summaryOpen;
  const activeFrame = replayMode && replayFrame ? replayFrame : frame;
  const activePending = replayMode ? null : pending;
  const activeLapsed = replayMode ? undefined : lapsed;
  // The frame outlives a guest's move from watching to a seat, so its handler reads these as they are now, not as they were when it loaded.
  // Hands belong to a table of several devices, and to the board as it is now.
  const [shareTouch, setShareTouch] = useState(() => settings().shareTouch !== false);
  const hiddenSeats = (frame?.seats ?? []).filter(people.isHidden).join(' ');
  // No hands until the host has said whom this seat blocks.
  handsOn.current = !local && !shared && !replayMode && (token === null || info?.blocked !== undefined);
  const touchShared = handsOn.current && token !== null && shareTouch;
  const gesture = useGestures({ on: showsGestures && handsOn.current && token !== null && online && !!frame && frame.seats.some((s) => s !== frame.seat && !frame.bots.includes(s)), frame, hiddenSeats, tell });
  gestures.current = gesture;
  /** Does it, and on a phone makes room to see it. */
  const atTable = (act: () => void) => () => {
    act();
    if (overlayDrawer) setDrawer(false);
  };
  const now = { frame: activeFrame, pending: activePending, lapsed: activeLapsed, busy, shellPanelOpen, replayMode, waiting, token, send, tell, hiddenSeats, touchShared, showsGestures };
  const latest = useRef(now);
  latest.current = now;
  // Send the first board once, whichever comes last: a frame to draw or a game ready to draw it.
  const [readyPort, setReadyPort] = useState<MessagePort | null>(null);
  const skipping = useRef<number | null>(null);
  useEffect(() => {
    if (!readyPort || !activeFrame) return;
    const mover = activeFrame.log.at(-1)?.seat;
    if (!replayMode && activeFrame.seat && mover && mover !== activeFrame.seat && liveSettings().skipOpponentReplays) {
      skipping.current = activeFrame.seq;
      readyPort.postMessage({ t: 'settings', settings: { ...liveSettings(), motion: 'off' } } satisfies ToFrame);
    } else if (skipping.current !== null) {
      skipping.current = null;
      postSettings();
    }
    readyPort.postMessage({ t: 'frame', frame: activeFrame, pending: activePending, lapsed: activeLapsed } satisfies ToGame);
  }, [readyPort, activeFrame, activePending, activeLapsed, replayMode]);
  // The frame applies the player's settings and platform tokens itself (sdk.ts connectToShell); changes reach an open table live.
  const postSettings = () => {
    const s = liveSettings();
    if (s.skipOpponentReplays || s.motion === 'off') catchUp();
    setTextPct(s.text);
    setShareTouch(s.shareTouch !== false);
    // The SDK copies motion to data-motion. Keep the three legacy values in storage only.
    const motion = s.reducedMotion ? 'off' : motionToken(s.animationSpeed);
    port.current?.postMessage({ t: 'settings', settings: { ...s, motion } });
  };
  const postPlatform = () => port.current?.postMessage({ t: 'platform', platform: (document.documentElement.dataset.platform as Platform) ?? 'other' } satisfies ToFrame);
  const postPanelOpen = (open: boolean) => port.current?.postMessage({ t: 'panel-open', open } satisfies ToFrame);
  const pointed = useRef<string[]>([]);
  const postPoint = (focus?: boolean) => port.current?.postMessage({ t: 'point', ids: pointed.current, ...(focus ? { focus } : {}) } satisfies ToFrame);
  const postHands = () => {
    if (!local && !shared) port.current?.postMessage({ t: 'hands', hidden: latest.current.hiddenSeats ? latest.current.hiddenSeats.split(' ') : [], share: latest.current.touchShared } satisfies ToHands);
  };
  const handUp = useRef(false);
  /** A game's page may say anything, and the same socket carries moves and chat, so only a hand built again here goes out. */
  const shareHand = (said: unknown) => {
    if (!latest.current.touchShared) return;
    if (settings().shareTouch === false) return setShareTouch(false); // turned off in another tab
    const hand = readHand(said);
    if (!hand) return;
    if (hand.t === 'raise' || hand.t === 'nudge') return; // the shell's own buttons
    if (hand.t === 'touch') handUp.current = hand.at !== null;
    latest.current.tell(hand);
  };
  useEffect(() => {
    if (!touchShared && handUp.current) {
      handUp.current = false;
      tell({ t: 'touch', at: null });
    }
    postHands();
  }, [hiddenSeats, touchShared]);
  const wantsFocus = useRef(false);
  const boardFocused = () => {
    if (!wantsFocus.current) return;
    wantsFocus.current = false;
    postPoint(true);
  };
  const focusBoard = () => {
    const board = frameEl.current;
    if (board?.matches(':focus')) boardFocused();
    else board?.focus();
  };
  const pointAt = (ids: string[], focus = false) => {
    pointed.current = ids;
    wantsFocus.current = focus;
    if (!focus) postPoint();
    else if (ready) focusBoard();
  };
  useEffect(() => {
    if (ready && wantsFocus.current) focusBoard();
  }, [ready]);
  useEffect(() => {
    addEventListener('bgc:settings', postSettings);
    return () => removeEventListener('bgc:settings', postSettings);
  }, []);
  useEffect(() => {
    postPanelOpen(shellPanelOpen);
  }, [shellPanelOpen]);

  const onFrameLoad = (e: SyntheticEvent<HTMLIFrameElement>) => {
    port.current?.close();
    setReadyPort(null);
    setShownSeq(null);
    setHudInfo(null);
    setShowsGestures(false);
    const ch = new MessageChannel();
    port.current = ch.port1;
    ch.port1.onmessage = (m: MessageEvent<ToShell>) => {
      const msg = m.data;
      const { frame: f, pending: p, busy: b, token, send } = latest.current;
      // Grow only: a frame that shrinks and regrows between turns moves the cards under a player's finger.
      if (msg?.t === 'size') {
        if (latest.current.waiting) return; // nothing is drawn yet, and the frame is not at its size
        // A game laid out for the viewport is never taller than its frame; one that is gets the flow layout for good.
        // Both heights come from the same frame layout: a bar that grows a line mid-report must not flip a fitting game to flow.
        // A game on an older Kit sends no viewport: its frame's own height stands in.
        if (msg.height > (msg.viewport ?? frameEl.current?.clientHeight ?? Infinity) + 1) setFlow(true);
        return setContent((h) => Math.max(h, Math.min(msg.height, 10_000)));
      }
      if (msg?.t === 'ready') {
        // A ready with no v is a v1 game (Harbour Watch on 0.1.0). With no version in common the banner asks for an update.
        const speaks = agreeProtocol(HOST_PROTOCOL_VERSIONS, [msg.v ?? 1]) !== null;
        setReadyPort(speaks ? ch.port1 : null);
        setOutdated(!speaks);
        setCanCatchUp(msg.catchUp === true);
        return speaks && (postPlatform(), postSettings(), postPanelOpen(latest.current.shellPanelOpen), postPoint(), postHands());
      }
      if (msg?.t === 'shown') {
        if (skipping.current === msg.seq) {
          skipping.current = null;
          postSettings();
        }
        return setShownSeq(msg.seq);
      }
      if (msg?.t === 'catch-up') return void catchUp();
      if (msg?.t === 'hand') return shareHand(msg.hand);
      if (msg?.t === 'gestures') return setShowsGestures(true);
      if (msg?.t === 'holding') return gestures.current?.holding(msg.on === true);
      if (msg?.t === 'hud') return setHudInfo(msg.hud ?? null);
      if (msg?.t === 'tool-closed') {
        const btn = inlineToolRefs.current[msg.id];
        if (btn && btn.offsetParent !== null) btn.focus();
        else (toolsTriggerRef.current ?? document.querySelector<HTMLElement>('.settings summary'))?.focus();
        return;
      }
      if (msg?.t === 'contrast') {
        const next = msg.contrast === 'more' ? 'more' : 'standard';
        document.documentElement.dataset.contrast = next;
        saveSettings({ ...settings(), contrast: next });
        return;
      }
      if (msg?.t === 'audio') {
        const cur = settings();
        saveSettings({
          ...cur,
          ...(typeof msg.audio?.muted === 'boolean' ? { muted: msg.audio.muted } : {}),
          ...(typeof msg.audio?.ambient === 'boolean' ? { ambient: msg.audio.ambient } : {}),
          ...(typeof msg.audio?.volume === 'number' && Number.isFinite(msg.audio.volume) ? { volume: Math.max(0, Math.min(1, msg.audio.volume)) } : {}),
        });
        return;
      }
      if (msg?.t === 'graphics') {
        const g = msg.graphics;
        if (g === 'auto' || g === 'ultra' || g === 'standard' || g === 'low' || g === 'compatibility') {
          saveSettings({ ...settings(), graphics: g, viewerMode: g === 'compatibility' ? 'compat' : 'tactile' });
        }
        return;
      }
      if (latest.current.replayMode) return;
      if (msg?.t === 'cancel') return setPicked(null);
      if (msg?.t === 'keep') return setPicked((was) => onKeep(was, msg.seq));
      if (msg?.t === 'confirm') {
        if (p === null || b || !f || f.outcome || f.seat === null || !f.activeSeats.includes(f.seat)) return;
        setPicked(null);
        return send({ t: 'move', move: p, clientMoveId: newId() });
      }
      if (msg?.t === 'undo') {
        if (!(isBehind(f) ? catchUp() : f)?.canUndo || b || token === null) return;
        return send({ t: 'undo' });
      }
      if (msg?.t !== 'propose' || !f || token === null) return;
      setMessage('');
      // A screen reader or a switch clicks with no press before it, so the table may still be behind: the move is judged on the newest.
      const now = (isBehind(f) && catchUp()) || f;
      // While a bot thinks, a move sent to the room would wait for it and then be played, with no confirm.
      if (!lesson && !now.outcome && !now.legalMoves.length && now.activeSeats.some((seat) => now.bots.includes(seat))) return setMessage('It is not your turn yet.');
      // A legal move waits for the player's confirm; anything else goes to the server, whose refusal explains it.
      if (legalIndex(now, msg.move) >= 0) setPicked({ seq: now.seq, move: msg.move, lapsed: false });
      else if (!b) {
        // One at a time: the rules may take this move, with no Confirm between it and the next.
        const id = newId();
        tried.current = typeof msg.about === 'string' && msg.about ? { id, about: msg.about.slice(0, ABOUT_MAX) } : null;
        send({ t: 'move', move: msg.move, clientMoveId: id });
      }
    };
    if (local && e.currentTarget.contentWindow) serveGame(e.currentTarget.contentWindow, info!.versionId, (err) => setMessage(err.message), boardFocused);
    // The sandboxed frame's origin is opaque, so '*' is the only target that reaches it; the port is private.
    e.currentTarget.contentWindow?.postMessage({ t: INIT, versions: [...HOST_PROTOCOL_VERSIONS] } satisfies Init, '*', [ch.port2]);
  };

  const drawerToggleRef = useRef<HTMLButtonElement>(null);
  /** What opened the drawer, the menu button or Help: focus goes back there. */
  const drawerOpenerRef = useRef<HTMLElement | null>(null);
  const drawerCloseRef = useRef<HTMLButtonElement>(null);
  const drawerRef = useRef<HTMLDivElement>(null);
  const drawerWasOpen = useRef(false);
  const summaryRef = useRef<HTMLElement>(null);
  const summaryCloseRef = useRef<HTMLButtonElement>(null);
  const viewSummaryRef = useRef<HTMLButtonElement>(null);
  const summaryWasOpen = useRef(false);
  const hadOutcomeRef = useRef(false);
  const effectiveBots = leftBots ?? frame?.bots ?? lobby?.bots ?? [];
  const timedOutSeats = frame?.timedOutSeats ?? [];
  const activeSeatId = frame?.seat ?? lobby?.seat ?? null;
  const seatList = frame?.seats ?? lobby?.seats ?? [];
  const canTalk = voice !== null && frame !== null && !arriving && !revokedReason && !leftTable && activeSeatId !== null;
  const isChatHost = token !== null && !shared && activeSeatId !== null && (lobby ? isLobbyHost(lobby) : activeSeatId === seatList.find((s) => !effectiveBots.includes(s)));
  const canLeave = token !== null && !shared && !lesson && !leftTable && !revoked && (frame ? !frame.outcome : !!lobby) && activeSeatId !== null && !effectiveBots.includes(activeSeatId);
  const botNumber = (seat: string) => {
    const idx = effectiveBots.indexOf(seat);
    return idx >= 0 ? idx + 1 : Number(seat.slice(1)) || 1;
  };
  const name = (seat: string) => {
    if (seat === activeSeatId && !effectiveBots.includes(seat)) return 'You';
    const custom = hudInfo?.seatNames?.[seat];
    if (effectiveBots.includes(seat)) return custom ? `${custom} (Bot)` : `Bot ${botNumber(seat)}`;
    const fromFrame = frame?.seatNames?.[seat]?.trim() || lobby?.seatNames?.[seat]?.trim();
    if (fromFrame) return fromFrame;
    const place = info?.seats.find((x) => x.seat === seat);
    return place ? (place.nickname ?? 'Open seat') : (custom ?? 'Open seat');
  };
  const shown = frame && shownSeq === frame.seq ? frame : null; // seq and turn show once the game frame has drawn this frame (T-5)
  const yourTurn = !!shown && !shown.outcome && !leftTable && shown.seat !== null && shown.activeSeats.includes(shown.seat);
  // A drop that mends at once is not worth saying.
  const [cutOff, setCutOff] = useState(false);
  useEffect(() => {
    if (online) return setCutOff(false);
    const say = setTimeout(() => setCutOff(true), 1000);
    return () => clearTimeout(say);
  }, [online]);
  const hasTimer = Boolean(frame && !frame.outcome && !revoked && typeof frame.turnDeadlineMs === 'number');
  const remainingMs = hasTimer ? remainingTurnMs(frame!.turnDeadlineMs!, nowMs, skewMs) : null;
  const lowTime = remainingMs !== null && isLowTime(remainingMs, info?.turnSeconds);
  const countdownText = remainingMs !== null ? formatCountdown(remainingMs) : '';

  useEffect(() => {
    if (!hasTimer) return;
    setNowMs(Date.now());
    const id = setInterval(() => setNowMs(Date.now()), 250);
    return () => clearInterval(id);
  }, [hasTimer, frame?.turnDeadlineMs]);

  const invitedTo = arriving && info ? arrivalTitle(info) : null; // a guest's tab names the game and its host
  useEffect(() => {
    const short = shortId(tableId);
    const topic = invitedTo ?? (gameTitle ? `${gameTitle} — Table ${short}` : `Table ${short}`);
    const baseTitle = `${topic} · Board Game Commons`;
    const isTurnTitle = yourTurn && !frame?.outcome && !revoked;
    const nextTitle = isTurnTitle ? 'Your turn · Board Game Commons' : baseTitle;
    document.title = nextTitle;
    let active = true;
    if (isTurnTitle) {
      queueMicrotask(() => {
        if (active) document.title = nextTitle;
      });
    }
    return () => {
      active = false;
      document.title = baseTitle;
    };
  }, [yourTurn, frame?.outcome, revoked, gameTitle, tableId, invitedTo]);

  useEffect(() => {
    // A hidden page draws nothing, so there the newest frame counts before the game has shown it.
    const now = shown ?? (document.hidden ? frame : null);
    if (!now || revoked) return;
    const mine = !now.outcome && !leftTable && now.seat !== null && now.activeSeats.includes(now.seat);
    if (prevYourTurnRef.current === false && mine) {
      const s = settings();
      playTurnChime(s, 'turn');
      // A player who takes no pushes still hears from this tab. One who does gets a single alert, because the two share a tag.
      notifyTurn(tableId, now.version.split('@')[0] ?? '', s);
    }
    prevYourTurnRef.current = mine;
  }, [shown, frame, leftTable, revoked, tableId]);

  useEffect(() => {
    if (!yourTurn || !lowTime || !hasTimer || frame?.turnDeadlineMs === undefined) return;
    if (lowWarnedDeadlineRef.current === frame.turnDeadlineMs) return;
    lowWarnedDeadlineRef.current = frame.turnDeadlineMs;
    playTurnChime(settings(), 'low');
  }, [yourTurn, lowTime, hasTimer, frame?.turnDeadlineMs]);

  useEffect(() => {
    if (!frame) return;
    if (lastLogSeqRef.current === null) {
      lastLogSeqRef.current = frame.seq;
      return;
    }
    if (frame.seq > lastLogSeqRef.current) {
      const added = frame.log.filter((e) => e.seq > lastLogSeqRef.current!);
      const timedOut = [...added].reverse().find((e) => e.events.some((ev) => ev.type === 'turn-timeout'));
      if (timedOut) {
        setTimeoutNotice(
          timedOut.seat === frame.seat || timedOut.mine
            ? 'Your turn timed out — a bot moved for you.'
            : `${name(timedOut.seat)} timed out — a bot moved for them.`,
        );
      } else {
        setTimeoutNotice('');
      }
      lastLogSeqRef.current = frame.seq;
    } else if (frame.seq < lastLogSeqRef.current) {
      lastLogSeqRef.current = frame.seq;
      setTimeoutNotice('');
    }
  }, [frame]);
  const waitingLabel = () => {
    const on = shown ?? frame;
    if (!on || !on.activeSeats.length) return 'the table';
    // Your own turn is told once the table shows it.
    const others = on.activeSeats.filter((seat) => seat !== on.seat);
    if (!others.length) return 'the table';
    const names = others.map(name);
    if (names.every((n) => n === 'Open seat')) return names.length === 1 ? 'an open seat' : `${names.length} open seats`;
    return names.join(', ');
  };
  const spectating = token === null && !shared;
  // Everyone the table waits for has gone, so say so beside their name.
  const waitedFor = frame && !frame.outcome && !yourTurn && !replayMode ? frame.activeSeats.filter((seat) => !frame.bots.includes(seat)) : [];
  const waitedAbsence = waitedFor.length === 1 && waitedFor.length === frame!.activeSeats.length ? away[waitedFor[0]] : undefined;
  const canTakeSeat = spectating && openSeats > 0 && !!onTakeSeat && !revokedReason && !frame?.outcome;
  const lobbyTurnDuration = lobby?.turnSeconds ? formatTurnDuration(lobby.turnSeconds) : '';
  const side = frame?.outcome ? sideResult(frame.outcome, frame.teams) : null;
  const banner = replayMode ? `Move ${replayIndex} of ${replayTotal}`
    : leftTable ? (local ? 'You left this table' : 'You left this table · Bot took over')
    : revokedReason ? (revokedKind === 'bot_takeover' || revokedKind === 'released' || revokedKind === 'closed' ? revokedReason : `Withdrawn: ${revokedReason}`)
    : outdated ? 'This game needs an update to play on this table.'
    : loadError && !info ? 'Could not load table'
    : lobby && !frame ? (lobbyOpenSeats > 0 ? `Waiting for ${lobbyOpenSeats} more ${lobbyOpenSeats === 1 ? 'player' : 'players'}` : 'Starting match…')
    : !frame || (!ready && !frame.outcome) ? 'Connecting…'
    : frame.outcome ? (hudInfo?.status ? hudInfo.status : `Game over · ${side ? `${side.who} ${side.won ? 'won' : 'lost'}` : frame.outcome.winners.length ? `Winner: ${frame.outcome.winners.map(name).join(', ')}` : 'No winner'}`)
    : lesson && !yourTurn ? `Learning ${gameTitle ?? 'the game'}` // the table waits for the player to read on, whoever moves next
    : hudInfo?.status ? hudInfo.status
    : yourTurn ? (pending ? 'Your turn · confirm move' : 'Your turn')
    : `Waiting for ${waitingLabel()}`;

  // The turn buttons are under the table, so what to do goes there, in the place of a Confirm with nothing to confirm yet.
  const turnBelow = !actionsUp && !frameConfirm && !frame?.outcome && !replayMode;
  const waitingOn = frame?.activeSeats.length === 1 ? name(frame.activeSeats[0]) : null;
  const split = turnBelow && token !== null && frame && ready && !leftTable && !revokedReason && !outdated && !(lesson && !yourTurn)
    ? splitStatus(banner, yourTurn, waitingOn === 'Open seat' ? null : waitingOn) : null;

  const startWithBots = async () => {
    if (!token || startingMatch) return;
    setStartingMatch(true);
    setMessage('');
    const r = await api('POST', `/tables/${tableId}/start`, { token });
    setStartingMatch(false);
    if (r.error) setMessage(r.error);
  };

  // Reset pagination count when filter or sort changes.
  useEffect(() => {
    setLogVisibleCount(MOVE_LOG_PAGE_SIZE);
  }, [logQuery, logSeat, logOrder]);

  const replayFramePath = useCallback(
    (moveIndex: number, seat: string | null) =>
      `/tables/${tableId}/replay/frame?move=${moveIndex}${seat ? `&seat=${encodeURIComponent(seat)}` : ''}`,
    [tableId],
  );

  const exitReplay = useCallback(() => {
    replaySeekReqRef.current++;
    setReplayPlaying(false);
    setReplaySeeking(false);
    setReplayMode(false);
    setReplayFrame(null);
    setReplayIndex(0);
    setReplayTotal(0);
    replayFrameCacheRef.current.clear();
  }, []);

  const seekReplay = useCallback(async (targetIndex: number) => {
    const clamped = Math.max(0, Math.min(replayTotal, Math.floor(targetIndex)));
    setReplayIndex(clamped);
    setReplayStatus('');
    const cached = replayFrameCacheRef.current.get(clamped);
    if (cached) {
      replaySeekReqRef.current++;
      setReplayFrame(cached);
      setReplaySeeking(false);
      return;
    }
    setReplaySeeking(true);
    const reqId = ++replaySeekReqRef.current;
    try {
      // A drag can cross dozens of positions in one paint. Only ask for the last one.
      await new Promise(requestAnimationFrame);
      if (reqId !== replaySeekReqRef.current || !replayModeRef.current) return;
      const res = await api('GET', replayFramePath(clamped, frame?.seat ?? null));
      if (reqId !== replaySeekReqRef.current || !replayModeRef.current) return;
      if (res.error) {
        setReplaySeeking(false);
        setReplayPlaying(false);
        setReplayStatus(res.error);
        return;
      }
      const nextFrame = res.frame as Frame;
      const nextIndex = typeof res.moveIndex === 'number' ? res.moveIndex : clamped;
      const cache = replayFrameCacheRef.current;
      if (cache.size >= 64) cache.delete(cache.keys().next().value!);
      cache.set(nextIndex, nextFrame);
      setReplayIndex(nextIndex);
      setReplayFrame(nextFrame);
      setReplaySeeking(false);
    } catch (e) {
      if (reqId !== replaySeekReqRef.current) return;
      setReplaySeeking(false);
      setReplayPlaying(false);
      setReplayStatus(e instanceof Error ? e.message : 'Could not reconstruct that move.');
    }
  }, [replayTotal, replayFramePath, frame?.seat]);

  const startReplay = useCallback(async (from = 0) => {
    if (!frame?.outcome || revokedReason || replayLoading || replayUnavailable) return;
    setReplayLoading(true);
    setReplayStatus('');
    try {
      const res = await api('GET', replayFramePath(from, frame.seat));
      if (res.error) {
        const status = (res as ApiError).status;
        if (status === 403) {
          const msg = 'This game keeps its raw replay private. You can still browse the full public move log in the Table drawer.';
          setReplayUnavailable(msg);
          setReplayStatus(msg);
        } else if (status === 409) {
          setReplayStatus('This match is still in play, so its replay is not available yet.');
        } else if (status === 410) {
          const msg = res.error || 'This game version was withdrawn, so its replay is no longer available.';
          setReplayUnavailable(msg);
          setReplayStatus(msg);
        } else {
          setReplayStatus(res.error);
        }
        setReplayLoading(false);
        return;
      }

      const initialFrame = res.frame as Frame;
      const initialMove = typeof res.moveIndex === 'number' ? res.moveIndex : from;
      const totalMoves = typeof res.totalMoves === 'number' ? res.totalMoves : frame.log.length;
      replayFrameCacheRef.current.clear();
      replayFrameCacheRef.current.set(initialMove, initialFrame);

      setReplayTotal(totalMoves);
      setReplayIndex(initialMove);
      setReplayFrame(initialFrame);
      setReplayPlaying(false);
      setReplayMode(true);
      setSummaryDismissed(true); // leaving the replay returns to the board, not to the summary
      setLogOrder('oldest');
      setReplayLoading(false);
    } catch (e) {
      setReplayLoading(false);
      setReplayStatus(e instanceof Error ? e.message : 'Could not start replay for this match.');
    }
  }, [frame, revokedReason, replayLoading, replayUnavailable, replayFramePath]);

  const toggleReplayPlay = useCallback(() => {
    if (replayTotal <= 0) return;
    setReplayPlaying((was) => {
      if (!was && replayIndexRef.current >= replayTotal) {
        void seekReplay(0);
      }
      return !was;
    });
  }, [replayTotal, seekReplay]);

  // Auto-play timer while replayPlaying is true.
  useEffect(() => {
    // The next step waits for the frame on its way, or a slow host would never show one.
    if (!replayMode || !replayPlaying || replaySeeking || replayTotal <= 0) return;
    if (replayIndex >= replayTotal) {
      setReplayPlaying(false);
      return;
    }
    const id = setTimeout(() => void seekReplay(replayIndex + 1), Math.round(1000 / replaySpeed));
    return () => clearTimeout(id);
  }, [replayMode, replayPlaying, replaySeeking, replayIndex, replaySpeed, replayTotal, seekReplay]);

  // Keyboard shortcuts for ReplayBar (Space, Left/Right arrows, Home/End, Escape).
  useEffect(() => {
    if (!replayMode || branching) return;
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector('details.settings[open], dialog[open]')) return;
      const target = e.target as HTMLElement | null;
      if (target && target.matches('input:not([type="range"]), textarea, select, [contenteditable=""], [contenteditable="true"]')) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const isRange = Boolean(target?.matches('input[type="range"]'));
      if (e.key === ' ' || e.code === 'Space') {
        if (target && target.closest('button, a, summary')) return;
        e.preventDefault();
        toggleReplayPlay();
        return;
      }
      if (isRange) return;
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setReplayPlaying(false);
        void seekReplay(replayIndexRef.current - 1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        setReplayPlaying(false);
        void seekReplay(replayIndexRef.current + 1);
      } else if (e.key === 'Home') {
        e.preventDefault();
        setReplayPlaying(false);
        void seekReplay(0);
      } else if (e.key === 'End') {
        e.preventDefault();
        setReplayPlaying(false);
        void seekReplay(replayTotal);
      } else if (e.key === 'Escape' && !overlayDrawer && !toolsOpen && !settingsOpen) {
        e.preventDefault();
        exitReplay();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [replayMode, branching, replayTotal, overlayDrawer, toolsOpen, settingsOpen, toggleReplayPlay, seekReplay, exitReplay]);

  const activeReplaySeq = replayMode && replayIndex > 0 && frame ? (frame.log[replayIndex - 1]?.seq ?? null) : null;

  // Keep the highlighted log entry in view as the player steps or plays through replay.
  useEffect(() => {
    if (!replayMode || activeReplaySeq === null) return;
    if (logVisibleCount < replayIndex && logOrder === 'oldest') {
      setLogVisibleCount(Math.ceil(replayIndex / MOVE_LOG_PAGE_SIZE) * MOVE_LOG_PAGE_SIZE);
    }
    requestAnimationFrame(() => {
      activeMoveRowRef.current?.scrollIntoView({ block: 'nearest' });
    });
  }, [replayMode, activeReplaySeq, replayIndex, logOrder, logVisibleCount]);

  // Read directly from the live frame.log so moves and undos always reflect the current log.
  const logEntries: readonly PublicLogEntry[] = frame?.log ?? [];
  const moveLogPage = useMemo(
    () =>
      queryMoveLog(logEntries, {
        query: logQuery,
        seat: logSeat,
        order: logOrder,
        visibleCount: logVisibleCount,
        seatName: name,
        formatEntry: (entry) =>
          entry.events
            .map((ev, idx) => {
              const custom = hudInfo?.logSummaries?.[entry.seq]?.[idx];
              return typeof custom === 'string' && custom.trim() ? custom : describe(ev, entry.seat, name, frame?.seats);
            })
            .join('; ') || 'acted',
      }),
    [logEntries, logQuery, logSeat, logOrder, logVisibleCount, hudInfo, frame?.seats, frame?.seat, frame?.seatNames, info?.seats, effectiveBots],
  );

  const confirmLeave = async () => {
    if (!token || leaving) return;
    setLeaving(true);
    setMessage('');
    const r = await api('POST', `/tables/${tableId}/leave`, { token });
    setLeaving(false);
    if (r.error) {
      setMessage(r.error);
      return;
    }
    removeSeat(tableId);
    stopWaiting(tableId);
    if (r.released) return location.assign('/queue'); // nothing of theirs is left here to look at
    setLeftTable(true);
    setLeaveConfirm(false);
    if (Array.isArray(r.bots)) setLeftBots(r.bots);
  };

  const confirmExpel = async (targetSeat: string) => {
    if (!token || expelling) return;
    setExpelling(targetSeat);
    setMessage('');
    const r = await api('POST', `/tables/${tableId}/expel`, { token, seat: targetSeat });
    setExpelling(null);
    if (r.error) {
      setMessage(r.error);
      return;
    }
    setExpelConfirm(null);
  };

  const retryLoad = () => {
    if (retryingLoad) return;
    setRetryingLoad(true);
    setLoadAttempt((n) => n + 1);
  };

  const confirm = useCallback(() => {
    if (pending === null) return;
    setPicked(null);
    setTimeoutNotice('');
    send({ t: 'move', move: pending, clientMoveId: newId() });
  }, [pending, send]);
  const [rematchError, setRematchError] = useState<ApiError | null>(null);
  const rematchTableId = rematchEvent?.tableId ?? info?.rematchTableId ?? null;
  const rematchInitiator = rematchEvent?.initiatedBy ?? null;
  const rematch = async (swap = false) => {
    if (!frame || !info || rematchLock.current || spectating) return;
    rematchLock.current = true;
    setRematchBusy(true);
    setRematchError(null);
    setMessage('');
    try {
      // Asked even when the rematch is already known: the host then makes sure its table is really there.
      const r = await api('POST', `/tables/${tableId}/rematch`, { token: rematchToken ?? token, ...(swap ? { swap } : {}) });
      const nextTableId = (r.tableId as string | undefined) ?? rematchTableId;
      if (!nextTableId) {
        rematchLock.current = false;
        setRematchBusy(false);
        if (isCapError(r)) return setRematchError(r);
        return setMessage(r.error);
      }
      // Somebody else opened it first, and chose the other way. Said here, so that nobody meets it at the table.
      if (!rematchTableId && r.swapped !== undefined && r.swapped !== swap) {
        rematchLock.current = false;
        setRematchBusy(false);
        setInfo((now) => now && { ...now, rematchTableId: nextTableId });
        return setMessage(r.swapped ? 'The rematch already started with seats swapped' : 'The rematch already started with the same seats');
      }
      if (shared) {
        await moveHotSeats(tableId, nextTableId);
        return location.assign(`/t/${nextTableId}?shared=1`);
      }
      const j = await joinTable(nextTableId, nickname, { guest }, token);
      if ('error' in j) {
        rematchLock.current = false;
        setRematchBusy(false);
        if (isCapError(j as ApiError)) return setRematchError(j as ApiError);
        return setMessage(j.error);
      }
      location.assign(`/t/${nextTableId}`);
    } catch {
      rematchLock.current = false;
      setRematchBusy(false);
      setMessage('Could not start a rematch. Check your connection and try again.');
    }
  };

  // Auto-clear transient non-blocking notices while the table is active, and allow Escape to dismiss floating alerts.
  useEffect(() => {
    if (!message || !frame || !online || revoked) return;
    const timer = setTimeout(() => setMessage(''), Math.max(6000, message.length * 90)); // a longer notice takes longer to read
    return () => clearTimeout(timer);
  }, [message, frame, online, revoked, setMessage]);

  useEffect(() => {
    setSummaryDismissed(false);
    setRated(false);
    hadOutcomeRef.current = false;
  }, [tableId]);

  useEffect(() => {
    const hasOutcome = Boolean(frame?.outcome);
    if (hasOutcome && !hadOutcomeRef.current) {
      setSummaryDismissed(false);
    }
    hadOutcomeRef.current = hasOutcome;
  }, [frame?.outcome]);

  useEffect(() => {
    if (shared || token === null || !frame?.outcome) return;
    const result = computeMatchResult(frame.outcome, frame.seat, frame.teams);
    const rawScore = frame.seat !== null ? frame.outcome.scores?.[frame.seat] : undefined;
    const score = typeof rawScore === 'number' && Number.isFinite(rawScore) ? rawScore : null;
    const endedAt = typeof info?.endedAt === 'number' ? info.endedAt : undefined;
    updateSeatMeta(tableId, {
      ...(info?.gameName ? { game: info.gameName } : {}),
      ...(result ? { status: outcomeLabel(result), result } : { status: 'Finished' }),
      score,
      ...(endedAt !== undefined ? { endedAt } : {}),
    });
  }, [shared, token, tableId, frame?.outcome, frame?.seat, info?.gameName, info?.endedAt]);

  useModalIsolation({ id: 'summary', active: summaryOpen });
  useEffect(() => {
    if (summaryOpen) {
      const container = summaryRef.current;
      if (container && !container.contains(document.activeElement)) {
        if (summaryCloseRef.current && summaryCloseRef.current.offsetParent !== null) summaryCloseRef.current.focus();
        else container.focus();
      }
      const onKey = (e: KeyboardEvent) => {
        if (e.key === 'Escape') {
          if (document.querySelector('details.settings[open], dialog[open]')) return;
          if (message) return;
          e.preventDefault();
          setSummaryDismissed(true);
          return;
        }
        if (e.key === 'Tab' && summaryRef.current) {
          const focusables = getFocusable(summaryRef.current);
          if (!focusables.length) {
            e.preventDefault();
            summaryRef.current.focus();
            return;
          }
          const first = focusables[0];
          const last = focusables[focusables.length - 1];
          const active = document.activeElement as HTMLElement | null;
          if (!active || !summaryRef.current.contains(active)) {
            e.preventDefault();
            (e.shiftKey ? last : first).focus();
          } else if (e.shiftKey) {
            if (active === first || active === summaryRef.current) {
              e.preventDefault();
              last.focus();
            }
          } else if (active === last) {
            e.preventDefault();
            first.focus();
          }
        }
      };
      window.addEventListener('keydown', onKey);
      summaryWasOpen.current = true;
      return () => window.removeEventListener('keydown', onKey);
    }
    if (summaryWasOpen.current) {
      summaryWasOpen.current = false;
      if (summaryDismissed && !drawerOpen) {
        viewSummaryRef.current?.focus();
      }
    }
  }, [summaryOpen, summaryDismissed, drawerOpen, message]);

  useEffect(() => {
    if (!message) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !drawerOpen && !toolsOpen && !settingsOpen) {
        e.preventDefault();
        setMessage('');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [message, drawerOpen, toolsOpen, settingsOpen, setMessage]);

  useBackCloses(overlayDrawer, () => setDrawer(false));
  useModalIsolation({
    id: 'table-drawer',
    active: overlayDrawer,
    restoreFocus: !drawerOpen,
    returnFocusTo: drawerOpenerRef,
  });

  useEffect(() => {
    if (drawerOpen) {
      const container = drawerRef.current;
      if ((overlayDrawer || drawer === true) && container && !container.contains(document.activeElement)) {
        if (drawerCloseRef.current && drawerCloseRef.current.offsetParent !== null) drawerCloseRef.current.focus();
        else container.focus();
      }
      const onKey = (e: KeyboardEvent) => {
        if (e.key === 'Escape') {
          if (document.querySelector('details.settings[open], dialog[open]')) return;
          e.preventDefault();
          setDrawer(false);
          return;
        }
        if (overlayDrawer && e.key === 'Tab' && drawerRef.current) {
          const focusables = getFocusable(drawerRef.current);
          if (!focusables.length) {
            e.preventDefault();
            drawerRef.current.focus();
            return;
          }
          const first = focusables[0];
          const last = focusables[focusables.length - 1];
          const active = document.activeElement as HTMLElement | null;
          if (!active || !drawerRef.current.contains(active)) {
            e.preventDefault();
            (e.shiftKey ? last : first).focus();
          } else if (e.shiftKey) {
            if (active === first || active === drawerRef.current) {
              e.preventDefault();
              last.focus();
            }
          } else if (active === last) {
            e.preventDefault();
            first.focus();
          }
        }
      };
      window.addEventListener('keydown', onKey);
      drawerWasOpen.current = true;
      return () => window.removeEventListener('keydown', onKey);
    }
    if (drawerWasOpen.current) {
      drawerWasOpen.current = false;
      if (drawer === false || drawerRef.current?.contains(document.activeElement)) {
        (drawerOpenerRef.current ?? drawerToggleRef.current)?.focus();
      }
    }
  }, [drawerOpen, drawer, overlayDrawer]);
  const match = useMemo(() => (info ? {
    tableId,
    moves: info.moves ?? frame?.log.length ?? 0,
    game: { frameUrl: info.frameUrl, page: info.page, ...(local ? { loaded: (w: Window) => serveGame(w, info.versionId, () => {}) } : {}) },
  } : null), [tableId, info, local, frame?.log.length]);
  // Asked for when the summary first opens, and kept while the player looks at the board.
  const [storyWanted, setStoryWanted] = useState(false);
  useEffect(() => setStoryWanted(false), [tableId]);
  useEffect(() => {
    if (summaryOpen && info) setStoryWanted(true);
  }, [summaryOpen, info]);
  const { told, ShareBoard } = useStory(storyWanted ? match : null, getApi);
  const [sharing, setSharing] = useState(false);
  const shareButton = useRef<HTMLButtonElement>(null);
  const wasSharing = useRef(false);
  useEffect(() => {
    if (!summaryOpen) setSharing(false);
  }, [summaryOpen]);
  useEffect(() => {
    if (wasSharing.current && !sharing) shareButton.current?.focus();
    wasSharing.current = sharing;
  }, [sharing]);
  const canRate = !!frame?.outcome && !revokedReason && token !== null && !local;
  const canRematch = !lesson && !!frame?.outcome && (token !== null || Boolean(shared));
  const canReplay = !lesson && !!frame?.outcome && !revokedReason;
  const showTurnControls = !lobby && !revokedReason && (token !== null || canRematch || canReplay);
  const visibleUnread = token !== null && !chatMuted ? unreadCount : 0;
  const drawerLabel = drawerOpen
    ? 'Close table menu'
    : canRate
      ? 'Rate this game'
      : visibleUnread > 0
        ? `Table, ${visibleUnread} unread ${visibleUnread === 1 ? 'message' : 'messages'}`
        : !lobby && openSeats
          ? `Table ${openSeats} open`
          : 'Table menu';
  const gameId = (frame?.version ?? lobby?.version ?? info?.versionId ?? '').split('@')[0];
  const picture = useContext(GameArt)(gameId);
  const moreGames = useContext(MoreGamesLink);
  const { rules, waiting: rulesWaiting } = useRules(drawerOpen && drawerTab === 'rules');
  const rulebook = rules?.rulebookFor(gameId);
  const livePhaseBadge = liveTurnPhaseBadge(frame);
  const jumpToRuleSection = (sectionId: RuleSectionId) => {
    setActiveRuleSection(sectionId);
    const target = drawerRef.current?.querySelector<HTMLElement>(`#rule-${sectionId}`);
    target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  const sharedBar = sharedAction?.(shown);
  const showBottomBar = !arriving && (replayMode || canTalk || (!actionsUp && showTurnControls) || Boolean(sharedBar));

  const confirmReady = pending !== null && !busy && yourTurn;
  const isMac = document.documentElement.dataset.platform === 'macos';
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (shellPanelOpen || document.querySelector('details.settings[open], dialog[open]')) return;
      const target = e.target as HTMLElement | null;
      if (target && target.matches('input, textarea, select, [contenteditable=""], [contenteditable="true"]')) return;
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'z') {
        if (frame?.canUndo && !busy && token !== null) {
          e.preventDefault();
          send({ t: 'undo' });
        }
        return;
      }
      if (!frameConfirm && e.key === 'Enter' && !e.metaKey && !e.ctrlKey && !e.altKey && confirmReady) {
        if (target && target.closest('button, a, summary, input, select, textarea')) return;
        e.preventDefault();
        confirm();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [shellPanelOpen, frameConfirm, frame?.canUndo, busy, token, confirmReady, send, confirm]);

  const confirmLabel = hudInfo?.confirmLabel?.trim() || 'Confirm move';
  const hasCustomConfirmLabel = Boolean(hudInfo?.confirmLabel?.trim());
  const turnButtons = showTurnControls && (
    <>
      {frame?.outcome ? (
        <>
          {canRematch && (
            <button
              type="button"
              className="primary"
              data-testid="rematch"
              aria-busy={rematchBusy || undefined}
              disabled={rematchBusy}
              onClick={() => void rematch()}
            >
              {rematchBusy ? 'Starting rematch…' : rematchTableId ? 'Join rematch' : 'Rematch'}
            </button>
          )}
          {canReplay && !replayMode && (
            <button
              type="button"
              className="secondary watch-replay-btn"
              data-testid="watch-replay"
              aria-busy={replayLoading || undefined}
              disabled={replayLoading || Boolean(replayUnavailable)}
              title={replayUnavailable ?? 'Watch a move-by-move visual replay of this match'}
              onClick={() => void startReplay()}
            >
              <svg className="btn-icon" viewBox="0 0 20 20" width="16" height="16" fill="currentColor" aria-hidden="true">
                <path d="M6.5 4.5l9 5.5-9 5.5V4.5z" />
              </svg>
              <span>{replayLoading ? 'Loading replay…' : replayUnavailable ? 'Replay private' : 'Watch replay'}</span>
            </button>
          )}
        </>
      ) : !frameConfirm && (
        <button
          type="button"
          className="primary confirm-btn"
          data-testid="confirm-move"
          data-ready={confirmReady || undefined}
          data-custom-label={hasCustomConfirmLabel || undefined}
          aria-label={confirmLabel}
          data-tooltip={confirmLabel}
          aria-busy={busy || undefined}
          disabled={!confirmReady}
          onClick={confirm}
        >
          <svg className="btn-icon" viewBox="0 0 18 18" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M3.5 9.5l3.5 3.5 7.5-8" />
          </svg>
          <span className="turn-action-label">{confirmLabel}</span>
          {confirmReady && <kbd className="kbd-badge" aria-hidden="true">↵</kbd>}
        </button>
      )}
      {token !== null && !frame?.outcome && (
        <button
          type="button"
          className="secondary undo-btn"
          data-testid="undo"
          aria-label="Undo"
          data-tooltip="Undo"
          aria-busy={busy || undefined}
          disabled={!frame?.canUndo || busy}
          onClick={() => send({ t: 'undo' })}
        >
          <svg className="btn-icon" viewBox="0 0 18 18" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M5.5 6.5H12a3.5 3.5 0 0 1 0 7H9" />
            <path d="M7.5 4L4.5 6.5 7.5 9" />
          </svg>
          <span className="turn-action-label">Undo</span>
          {frame?.canUndo && <kbd className="kbd-badge" aria-hidden="true">{isMac ? '⌘Z' : 'Ctrl+Z'}</kbd>}
        </button>
      )}
    </>
  );
  useEffect(() => {
    if (!toolsOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setToolsOpen(false);
        toolsTriggerRef.current?.setAttribute('data-tooltip-suppressed', 'true');
        toolsTriggerRef.current?.focus();
      }
    };
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (!toolsMenuRef.current?.contains(target) && !toolsTriggerRef.current?.contains(target)) {
        setToolsOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('pointerdown', onDown);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('pointerdown', onDown);
    };
  }, [toolsOpen]);

  const openGameTool = (id: string) => {
    setToolsOpen(false);
    port.current?.postMessage({ t: 'tool', id } satisfies ToFrame);
  };
  // A menu with only Display in it is no use, so Settings has Display then.
  const tools = hudInfo?.tools ?? [];
  const display = !inlineTools && tools.length === 1 && tools[0].id === 'display' ? tools[0] : undefined;
  const gameTools = display ? [] : tools;

  const bar = (
    <>
      <h1
        ref={bannerRef}
        tabIndex={-1}
        className={`banner${yourTurn && !cutOff ? ' mine' : ''}${confirmReady && !cutOff ? ' ready' : ''}${spectating ? ' spectating' : ''}`}
        data-testid="seated"
        data-spectating={spectating || undefined}
        data-replay={replayMode || undefined}
        data-header-actions={headerActions || undefined}
        data-large-text={textPct >= 200 || undefined}
        data-short={split ? true : undefined}
        aria-live="polite"
      >
        <span className="banner-dot" aria-hidden="true" />
        {replayMode && (
          <span className="banner-badge replay-badge" data-testid="replay-badge">
            Replay
          </span>
        )}
        {!replayMode && spectating && (
          <span className="banner-badge spectator-badge" data-testid="spectating-badge">
            Watching{online && !revokedReason && <span className="live-mark"> · Live</span>}
          </span>
        )}
        {hudInfo?.badge && !revokedReason && frame && !frame.outcome && (
          <><span className="banner-badge">{hudInfo.badge}</span> </>
        )}
        <span className="banner-text">
          {cutOff && !revokedReason && !(loadError && !info) ? 'Reconnecting…'
            : split ? <><span className={split.name.length > 6 ? 'turn-long' : undefined} aria-hidden="true">{split.name && <span className="turn-name">{split.name}</span>}{split.turn}</span><span className="btn-word">{split.whole}</span></>
            : banner}
          {waitedAbsence && online && !cutOff && !revokedReason && <span className="sub" data-testid="waiting-absent"> · {ABSENCE_WORDS[waitedAbsence]}</span>}
        </span>
      </h1>
      {lobby && !frame && lobbyTurnDuration && !revokedReason && (
        <span className="lobby-timer-pill" data-testid="lobby-timer-paused">
          <svg className="timer-icon" viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="8" cy="8" r="6" />
            <path d="M8 4.75V8l2.25 1.5" />
          </svg>
          <span>{lobbyTurnDuration}<span className="lobby-timer-words"> turn clock · Paused</span></span>
        </span>
      )}
      {hasTimer && (
        <span
          className={`turn-timer-badge${lowTime ? ' low' : ''}`}
          role="timer"
          data-testid="turn-timer-badge"
          data-low={lowTime || undefined}
          aria-label={`${lowTime ? 'Low time remaining' : 'Time remaining'}: ${countdownText}`}
        >
          {lowTime ? (
            <svg className="timer-icon" viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M8 2.2L14.2 13H1.8L8 2.2z" />
              <path d="M8 6.4v2.8" />
              <circle cx="8" cy="11.2" r="0.6" fill="currentColor" stroke="none" />
            </svg>
          ) : (
            <svg className="timer-icon" viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <circle cx="8" cy="8" r="6" />
              <path d="M8 4.75V8l2.25 1.5" />
            </svg>
          )}
          <span className="timer-value">{countdownText}</span>
        </span>
      )}
      {gameTools.length > 0 && (inlineTools ? (
        <div className="game-tools" role="group" aria-label="Game tools">
          {gameTools.map((tool) => {
            const visible = tool.shortLabel ?? tool.label;
            const aria = inlineToolAriaLabel(tool);
            return (
              <button
                key={tool.id}
                ref={(el) => { inlineToolRefs.current[tool.id] = el; }}
                type="button"
                className={`${tool.emphasis === 'accent' ? 'secondary tool-accent' : 'quiet'} tool-btn`}
                data-tool-id={tool.id}
                aria-label={aria}
                onClick={() => openGameTool(tool.id)}
              >
                <ToolIcon icon={tool.icon} />
                <span className="tool-label">{visible}</span>
                {tool.badge && <> <span className="tool-badge" aria-hidden="true">{tool.badge}</span></>}
              </button>
            );
          })}
        </div>
      ) : (
        <div className="tools-wrap">
          <button
            ref={toolsTriggerRef}
            type="button"
            className="icon-btn quiet tools-toggle"
            aria-expanded={toolsOpen}
            aria-controls="game-tools-menu"
            aria-label="Table tools"
            data-tooltip="Table tools"
            onBlur={() => toolsTriggerRef.current?.removeAttribute('data-tooltip-suppressed')}
            onPointerEnter={() => toolsTriggerRef.current?.removeAttribute('data-tooltip-suppressed')}
            onClick={() => setToolsOpen((o) => !o)}
          >
            <svg className="icon" viewBox="0 0 20 20" width="18" height="18" fill="currentColor" aria-hidden="true">
              <circle cx="4" cy="10" r="1.6" /><circle cx="10" cy="10" r="1.6" /><circle cx="16" cy="10" r="1.6" />
            </svg>
            <span className="btn-word">Table tools</span>
          </button>
          {toolsOpen && (
            <div id="game-tools-menu" ref={toolsMenuRef} className="tools-menu" role="group" aria-label="Table tools">
              {gameTools.map((tool) => {
                const aria = tool.badge ? `${tool.label} ${tool.badge}` : tool.label;
                return (
                  <button
                    key={tool.id}
                    type="button"
                    className={`quiet tools-item${tool.emphasis === 'accent' ? ' tool-accent' : ''}`}
                    data-tool-id={tool.id}
                    aria-label={aria}
                    onClick={() => openGameTool(tool.id)}
                  >
                    <ToolIcon icon={tool.icon} />
                    <span className="tool-label">{tool.label}</span>
                    {tool.badge && <> <span className="tool-badge" aria-hidden="true">{tool.badge}</span></>}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      ))}
      {actionsUp && turnButtons && <div className="actionbar" data-compact-actions={headerActions || undefined} role="toolbar" aria-label="Turn actions">{turnButtons}</div>}
      {frame?.outcome && !unshown && !revokedReason && !lesson && !summaryOpen && (
        <button
          ref={viewSummaryRef}
          type="button"
          className="secondary view-summary-btn"
          data-testid="view-summary"
          aria-label="View summary"
          onClick={() => {
            if (replayMode) exitReplay();
            setDrawer(false);
            setSummaryDismissed(false);
          }}
        >
          <span className="view-summary-full">View summary</span>
          <span className="view-summary-short" aria-hidden="true">Summary</span>
        </button>
      )}
      {canTakeSeat && (
        <button type="button" className="primary take-seat-btn" data-testid="take-seat" onClick={onTakeSeat}>
          Take a seat
        </button>
      )}
      <button
        ref={drawerToggleRef}
        type="button"
        className="icon-btn drawer-toggle"
        aria-expanded={drawerOpen}
        aria-controls="table-drawer"
        aria-label={drawerLabel}
        data-tooltip={drawerOpen ? 'Close' : canRate ? 'Rate game' : 'Table menu'}
        onClick={() => {
          drawerOpenerRef.current = drawerToggleRef.current;
          setDrawer(!drawerOpen);
        }}
      >
        {drawerOpen ? (
          <svg className="icon" viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
            <path d="M5 5l10 10M15 5L5 15" />
          </svg>
        ) : (
          <svg className="icon" viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" aria-hidden="true">
            <path d="M3.5 5.5h13M3.5 10h13M3.5 14.5h13" />
          </svg>
        )}
        <span className="icon-btn-label">{drawerOpen ? 'Close' : canRate ? 'Rate' : 'Table'}</span>
        {!drawerOpen && canRate && <> <span className="toggle-pill" aria-hidden="true">Rate</span></>}
        {!drawerOpen && !canRate && visibleUnread > 0 && <> <span className="toggle-badge chat-unread-badge" data-testid="chat-unread-badge" aria-hidden="true">{visibleUnread > 99 ? '99+' : visibleUnread}</span></>}
        {!drawerOpen && !canRate && !lobby && visibleUnread === 0 && openSeats > 0 && <> <span className="toggle-badge" aria-hidden="true">{openSeats}</span></>}
      </button>
    </>
  );

  return (
    <div className={`table${fits ? '' : ' flow'}`} style={seatStyle} data-testid={arriving ? 'arrival-view' : 'seat-view'} data-seq={shown?.seq} data-your-turn={String(yourTurn)}>
      {slot && !arriving && createPortal(bar, slot)}
      {settingsSlot && !arriving && display && createPortal(
        <button
          type="button"
          className="secondary"
          data-tool-id="display"
          onClick={() => {
            document.querySelector<HTMLDetailsElement>('.settings[open]')!.open = false;
            openGameTool('display');
          }}
        >
          <ToolIcon icon="display" />
          {display.label}
        </button>, settingsSlot)}
      <div className="stagebox">
        {frame?.outcome && rematchTableId && !rematchDismissed && !revoked && (
          <div className="rematch-banner" data-testid="rematch-banner" role="region" aria-label="Rematch invitation" inert={overlayDrawer || summaryOpen}>
            <div className="rematch-banner-copy">
              <svg className="rematch-banner-icon" viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M10 3a4.5 4.5 0 0 0-4.5 4.5v2.7L4 12.5h12l-1.5-2.3V7.5A4.5 4.5 0 0 0 10 3z" />
                <path d="M8.5 15.5a1.5 1.5 0 0 0 3 0" />
              </svg>
              <p>
                {rematchInitiator ? (
                  <><strong>{rematchInitiator}</strong> started a rematch{rematchEvent?.swapped ? ', seats swapped' : ''}</>
                ) : (
                  <>A rematch is ready</>
                )}
              </p>
            </div>
            <div className="rematch-banner-actions">
              <button type="button" className="quiet" data-testid="rematch-dismiss" onClick={() => setRematchDismissed(true)}>
                Dismiss
              </button>
              {spectating ? (
                <>
                  <a className="btn secondary" data-testid="rematch-join-nickname" href={`/t/${rematchTableId}`}>
                    Join with nickname
                  </a>
                  <a className="btn primary" data-testid="rematch-watch" href={`/t/${rematchTableId}?watch=1`}>
                    Watch rematch
                  </a>
                </>
              ) : (
                <button type="button" className="primary" data-testid="rematch-join" aria-busy={rematchBusy || undefined} disabled={rematchBusy} onClick={() => void rematch()}>
                  Join rematch
                </button>
              )}
            </div>
          </div>
        )}
        {overlayDrawer && (
          <div className="side-scrim" data-testid="drawer-scrim" aria-hidden="true" onClick={() => setDrawer(false)} />
        )}
        <div
          ref={drawerRef}
          tabIndex={-1}
          id="table-drawer"
          className="side"
          role={overlayDrawer ? 'dialog' : 'complementary'}
          aria-modal={overlayDrawer || undefined}
          data-open={String(drawerOpen)}
          data-overlay={overlayDrawer ? 'true' : undefined}
          data-tab={drawerTab}
          aria-label="Table"
          hidden={!drawerOpen}
        >
          <div className="side-head">
            <div className="side-title">
              <h2>{drawerTab === 'rules' ? (rulebook ? `${rulebook.title} Rules` : 'Rules') : drawerTab === 'report' ? 'Report Bug' : 'Table'}</h2>
              {seatList.length ? <p className="side-subtitle">{seatList.length} {seatList.length === 1 ? 'Player' : 'Players'}</p> : null}
              {(drawerTab === 'table' || drawerTab === 'rules') && <ChangedOptions changed={info?.changedOptions} />}
            </div>
            <button ref={drawerCloseRef} type="button" className="secondary side-close" onClick={() => setDrawer(false)}>Close</button>
            <Tablist
              className="drawer-tabs"
              tabClassName="quiet drawer-tab"
              ariaLabel="Table drawer sections"
              activeId={drawerTab}
              onSelect={setDrawerTab}
              items={([
                {
                  id: 'table',
                  tabId: 'tab-table',
                  panelId: 'panel-table',
                  testId: 'tab-table',
                  label: (
                    <>
                      <svg className="btn-icon" viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <circle cx="7.5" cy="7" r="2.5" />
                        <path d="M3 15.5C3.5 13 5.2 11.8 7.5 11.8C9.8 11.8 11.5 13 12 15.5" />
                        <circle cx="13.5" cy="7.5" r="2" />
                        <path d="M13.5 11.8C15.2 11.9 16.5 13 17 15" />
                      </svg>
                      <span>Table</span>
                    </>
                  ),
                },
                {
                  id: 'chat',
                  tabId: 'tab-chat',
                  panelId: 'panel-chat',
                  testId: 'tab-chat',
                  ariaLabel: drawerTab !== 'chat' && visibleUnread > 0
                    ? `Chat, ${visibleUnread} unread ${visibleUnread === 1 ? 'message' : 'messages'}`
                    : undefined,
                  label: (
                    <>
                      <svg className="btn-icon" viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M3.5 5.5A2 2 0 0 1 5.5 3.5H14.5A2 2 0 0 1 16.5 5.5V12A2 2 0 0 1 14.5 14H8L4.2 16.8C3.8 17.1 3.5 16.9 3.5 16.4V5.5Z" />
                      </svg>
                      <span>Chat</span>
                      {drawerTab !== 'chat' && visibleUnread > 0 && (
                        <span className="tab-unread-badge" data-testid="tab-unread-badge" aria-hidden="true">{visibleUnread > 99 ? '99+' : visibleUnread}</span>
                      )}
                    </>
                  ),
                },
                {
                  id: 'rules',
                  tabId: 'tab-rules',
                  panelId: 'panel-rules',
                  testId: 'drawer-tab-rules',
                  label: (
                    <>
                      <svg className="btn-icon" viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M2.5 5.5C2.5 4.7 3.2 4 4 4H7.5C8.9 4 10 5.1 10 6.5V16C10 15 9.1 14.2 8 14.2H4C3.2 14.2 2.5 13.5 2.5 12.7V5.5Z" />
                        <path d="M17.5 5.5C17.5 4.7 16.8 4 16 4H12.5C11.1 4 10 5.1 10 6.5V16C10 15 10.9 14.2 12 14.2H16C16.8 14.2 17.5 13.5 17.5 12.7V5.5Z" />
                      </svg>
                      <span>Rules</span>
                    </>
                  ),
                },
                {
                  id: 'report',
                  tabId: 'tab-report',
                  panelId: 'panel-report',
                  testId: 'drawer-tab-report',
                  ariaLabel: 'Report Bug',
                  label: (
                    <>
                      <svg className="btn-icon" viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M7.5 6.5V5.5A2.5 2.5 0 0 1 12.5 5.5V6.5" />
                        <rect x="6" y="6.5" width="8" height="9.5" rx="4" />
                        <path d="M6 10H3.5M14 10H16.5M6.3 13.2L4 14.8M13.7 13.2L16 14.8M6.5 7.5L4.5 6M13.5 7.5L15.5 6" />
                      </svg>
                      <span>Bug</span>
                    </>
                  ),
                },
              ] satisfies readonly TabItem<'table' | 'chat' | 'rules' | 'report'>[]).filter((tab) => !local || (tab.id !== 'chat' && tab.id !== 'report'))}
            />
          </div>
          <TabPanel id="panel-table" labelledBy="tab-table" active={drawerTab === 'table'} className="drawer-panel drawer-panel-table">
              {canRate && token !== null && !summaryOpen && (
                <Feedback tableId={tableId} token={token} rated={rated} onRated={() => setRated(true)} />
              )}
              <section className="seats" aria-label="Seats">
                <h2>Seats</h2>
                {gesture.on && (
                  <div className="table-gestures" role="group" aria-label="At the table">
                    <button type="button" className="secondary" data-testid="shake-table" aria-disabled={gesture.resting.shake || undefined} onClick={gesture.resting.shake ? undefined : atTable(gesture.shake)}>Shake the table</button>
                    <button type="button" className="secondary" data-testid="high-five" aria-pressed={gesture.handUp} aria-disabled={gesture.resting.raise || gesture.handUp || undefined} onClick={gesture.resting.raise || gesture.handUp ? undefined : atTable(gesture.raise)}>High five</button>
                  </div>
                )}
                <ul>
                  {seatList.map((seat, i) => {
                    const bot = effectiveBots.includes(seat);
                    const custom = hudInfo?.seatNames?.[seat];
                    const infoSeat = info?.seats.find((s) => s.seat === seat);
                    const occupied = Boolean(infoSeat?.nickname || lobby?.seatNames?.[seat]);
                    const isTimedOut = !bot && Boolean(frame) && !frame!.outcome && timedOutSeats.includes(seat);
                    const canExpelSeat = isTimedOut && canLeave && seat !== frame!.seat;
                    const seatLabel = bot
                      ? (custom ? `${custom} (Bot)` : `Bot ${botNumber(seat)}`)
                      : seat === activeSeatId
                        ? `${nickname} (you)`
                        : name(seat);
                    const isSelf = !local && !bot && seat === activeSeatId && token !== null && !shared && !info?.linked;
                    const canReissue = !bot && info?.linkToken !== undefined && activeSeatId === 's0' && seat !== activeSeatId && occupied && token !== null && !shared;
                    const personKey = `seat-${seat}`;
                    const isOther = !local && !bot && seat !== activeSeatId && occupied && token !== null && !shared;
                    return (
                      <li
                        key={seat}
                        className={`seat-card${isTimedOut ? ' seat-timed-out' : ''}`}
                        data-testid={lobby && !frame ? 'drawer-seat' : 'seat'}
                        data-seat={seat}
                        data-bot={String(bot)}
                        data-timed-out={String(isTimedOut)}
                        style={{ '--seat': `var(--bgc-seat-${i % SEAT_SHAPES.length})` } as CSSProperties}
                      >
                        <div className="seat-head">
                          <span className="shape" aria-hidden="true">{SEAT_SHAPES[i % SEAT_SHAPES.length]}</span>
                          {drawerOpen && (bot || occupied) && <SeatFigure id={figureOf(seatList, seat, (frame ?? lobby)?.figures)} place={i} bot={bot} />}
                          {isOther ? (
                            <span className="who">
                              <PersonName name={seatLabel} testId={`person-${seat}`} controls={`person-${personKey}`} open={openPerson === personKey} onToggle={() => setOpenPerson((k) => (k === personKey ? null : personKey))} />
                            </span>
                          ) : <span className="who">{seatLabel}</span>}
                          {isOther && people.isHidden(seat) && <span className="tag tag-quiet" data-testid={`hidden-${seat}`}>{people.isBlocked(seat) ? 'Blocked' : 'Muted'}</span>}
                          {away[seat] && !bot && seat !== activeSeatId && <span className="tag tag-quiet" data-testid={`absent-${seat}`}>{ABSENCE_WORDS[away[seat]]}</span>}
                          {frame?.teams?.[seat] && <span className="tag tag-quiet" data-testid={`team-${seat}`}>{frame.teams[seat]}</span>}
                          {isTimedOut ? (
                            <span className="tag tag-afk" data-testid={`afk-${seat}`}>Timed out</span>
                          ) : frame && frame.activeSeats.includes(seat) && !frame.outcome ? (
                            <span className="tag">to move</span>
                          ) : lobby && !frame && !bot && !occupied ? (
                            <span className="tag">Waiting…</span>
                          ) : null}
                          {isOther && !people.isHidden(seat) && gesture.mayNudge(seat) && (
                            <button type="button" className="quiet seat-action" data-testid={`nudge-${seat}`} aria-label={`Nudge ${seatLabel}`} onClick={atTable(() => ((nudged.current = seat), gesture.nudge(seat)))}>Nudge</button>
                          )}
                          {isSelf && (
                            <button
                              type="button"
                              className="quiet seat-action"
                              data-testid="copy-seat-link"
                              disabled={recoveryBusy === 'self'}
                              onClick={mintOwnSeatLink}
                            >
                              {recoveryBusy === 'self' ? 'Creating…' : 'Copy seat link'}
                            </button>
                          )}
                          {canReissue && (
                            <button
                              type="button"
                              className="quiet seat-action"
                              data-testid={`reissue-seat-${seat}`}
                              disabled={recoveryBusy === seat}
                              onClick={() => reissueSeatLink(seat, infoSeat?.nickname ?? seatLabel)}
                            >
                              {recoveryBusy === seat ? 'Reissuing…' : 'Reissue seat link'}
                            </button>
                          )}
                        </div>
                        {drawerOpen && !bot && seat === ownSeat && <FigureChoice id={figureOf(seatList, seat, (frame ?? lobby)?.figures)} place={i} onChoose={chooseFigure} />}
                        {isOther && openPerson === personKey && <PersonActions id={`person-${personKey}`} name={seatLabel} seat={seat} people={people} />}
                        {canExpelSeat && (
                          <div className="seat-expel">
                            <p className="seat-note">No move in time. Any player can hand this seat to a bot.</p>
                            {expelConfirm === seat ? (
                              <div className="expel-actions">
                                <button
                                  type="button"
                                  className="danger"
                                  data-testid={`confirm-expel-${seat}`}
                                  aria-busy={expelling === seat || undefined}
                                  disabled={expelling === seat}
                                  onClick={() => confirmExpel(seat)}
                                >
                                  {expelling === seat ? 'Expelling…' : 'Confirm expel'}
                                </button>
                                <button
                                  type="button"
                                  className="secondary"
                                  data-testid={`cancel-expel-${seat}`}
                                  disabled={expelling === seat}
                                  onClick={() => setExpelConfirm(null)}
                                >
                                  Cancel
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                className="danger expel-btn"
                                data-testid={`expel-${seat}`}
                                onClick={() => setExpelConfirm(seat)}
                              >
                                Expel to bot
                              </button>
                            )}
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
                {people.error && drawerTab === 'table' && <p className="msg" role="alert">{people.error}</p>}
                {recoveryError && <p className="msg" role="alert">{recoveryError}</p>}
                {recovery && (
                  <div className="recovery-box" data-testid="seat-recovery-notice" role="status">
                    <p className="recovery-title">
                      {recovery.copied
                        ? `One-time link for ${recovery.label} copied (expires in 15 min)`
                        : `One-time link for ${recovery.label} ready (expires in 15 min)`}
                    </p>
                    <div className="recovery-row">
                      <code className="recovery-code" data-testid="recovery-code-badge">{recovery.code}</code>
                      <button
                        type="button"
                        className="secondary"
                        onClick={async () => {
                          const copied = await copyText(recovery.url);
                          setRecovery((prev) => (prev ? { ...prev, copied } : null));
                        }}
                      >
                        {recovery.copied ? 'Copied' : 'Copy link'}
                      </button>
                      <button type="button" className="quiet" onClick={() => setRecovery(null)}>Dismiss</button>
                    </div>
                  </div>
                )}
              </section>
              {leftTable ? (
                <section className="leave-card leave-done" data-testid="left-table-notice" role="status">
                  <p className="leave-note">{local ? 'You left this table, and the game was deleted.' : 'You left this table. A bot has taken over your seat and this table was removed from your queue.'}</p>
                  <a className="btn secondary" href="/queue">Back to your queue</a>
                </section>
              ) : canLeave && frame ? (
                <section className="leave-card" aria-label="Leave table">
                  {leaveConfirm ? (
                    <>
                      <p className="leave-confirm-title">{local ? 'Leave this table? This deletes the game.' : 'Leave this table? A bot will take over your seat.'}</p>
                      <div className="leave-actions">
                        <button
                          type="button"
                          className="danger"
                          data-testid="confirm-leave"
                          aria-busy={leaving || undefined}
                          disabled={leaving}
                          onClick={confirmLeave}
                        >
                          {leaving ? 'Leaving…' : 'Confirm leave'}
                        </button>
                        <button
                          type="button"
                          className="secondary"
                          data-testid="cancel-leave"
                          disabled={leaving}
                          onClick={() => setLeaveConfirm(false)}
                        >
                          Stay at table
                        </button>
                      </div>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="leave-btn"
                        data-testid="leave-table"
                        onClick={() => setLeaveConfirm(true)}
                      >
                        Leave table
                      </button>
                      {!local && <p className="leave-note">A bot will finish your seat and remove this table from your queue.</p>}
                    </>
                  )}
                </section>
              ) : null}
              <section className="log" aria-label="Moves so far" data-testid="moves-section">
                <div className="log-head">
                  <h2>Moves{moveLogPage.totalEntries > 0 ? <span className="log-count"> ({moveLogPage.totalEntries})</span> : null}</h2>
                  <button
                    type="button"
                    className="quiet log-sort-btn"
                    data-testid="log-sort-toggle"
                    aria-pressed={logOrder === 'oldest'}
                    title={logOrder === 'oldest' ? 'Showing oldest first — click to show newest first' : 'Showing newest first — click to show oldest first'}
                    onClick={() => setLogOrder((prev) => (prev === 'oldest' ? 'newest' : 'oldest'))}
                  >
                    <svg className="btn-icon" viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M7 4v12M4.5 6.5L7 4l2.5 2.5M13 16V4M10.5 13.5L13 16l2.5-2.5" />
                    </svg>
                    <span>{logOrder === 'oldest' ? 'Oldest first' : 'Newest first'}</span>
                  </button>
                </div>
                {moveLogPage.totalEntries > 0 && (
                  <div className="log-controls">
                    <input
                      type="search"
                      className="log-search"
                      data-testid="log-search"
                      aria-label="Search moves"
                      placeholder="Search moves..."
                      value={logQuery}
                      onChange={(e) => setLogQuery(e.target.value)}
                    />
                    <select
                      className="log-seat-filter"
                      data-testid="log-seat-filter"
                      aria-label="Filter by seat"
                      value={logSeat}
                      onChange={(e) => setLogSeat(e.target.value)}
                    >
                      <option value="all">All seats</option>
                      {(frame?.seats ?? []).map((seat) => (
                        <option key={seat} value={seat}>{name(seat)}</option>
                      ))}
                    </select>
                  </div>
                )}
                {moveLogPage.totalEntries === 0 ? (
                  <p className="log-empty">No moves yet.</p>
                ) : moveLogPage.items.length === 0 ? (
                  <p className="log-empty" data-testid="log-no-matches">No moves match your filter.</p>
                ) : (
                  <>
                    <ol
                      className="log-list"
                      data-testid="move-log-list"
                      tabIndex={0}
                      aria-label={logOrder === 'oldest' ? 'Move log, oldest first' : 'Move log, newest first'}
                    >
                      {moveLogPage.items.map((item) => {
                        const isActive = replayMode && activeReplaySeq === item.entry.seq;
                        return (
                          <li key={item.entry.seq} className={`log-item${isActive ? ' active' : ''}`} data-seq={item.entry.seq} data-active={isActive || undefined}>
                            {replayMode ? (
                              <button
                                ref={isActive ? activeMoveRowRef : undefined}
                                type="button"
                                className={`quiet log-row-btn${isActive ? ' active' : ''}`}
                                data-testid={`move-row-${item.entry.seq}`}
                                aria-current={isActive ? 'step' : undefined}
                                onClick={() => {
                                  setReplayPlaying(false);
                                  void seekReplay(item.moveIndex);
                                }}
                              >
                                <span className="log-seq">{item.entry.seq}</span>
                                <span className="log-body"><b>{item.seatName}</b> {item.text}</span>
                              </button>
                            ) : (
                              <div className="log-row-static" data-testid={`move-row-${item.entry.seq}`}>
                                <span className="log-seq">{item.entry.seq}</span>
                                <span className="log-body"><b>{item.seatName}</b> {item.text}</span>
                              </div>
                            )}
                          </li>
                        );
                      })}
                    </ol>
                    {moveLogPage.hasMore && (
                      <button
                        type="button"
                        className="secondary log-load-more"
                        data-testid="log-load-more"
                        onClick={() => setLogVisibleCount((c) => c + MOVE_LOG_PAGE_SIZE)}
                      >
                        {logOrder === 'newest' ? 'Load older moves' : 'Load more moves'} ({moveLogPage.remaining} remaining)
                      </button>
                    )}
                  </>
                )}
              </section>
              {!local && !(lobby && !frame) && <Invite tableId={tableId} info={info} gameTitle={gameTitle} />}
              <a className="btn quiet side-queue" href="/queue" title="Leave this table and open your queue">Your turn queue</a>
          </TabPanel>
          <TabPanel id="panel-chat" labelledBy="tab-chat" active={drawerTab === 'chat'} className="drawer-panel drawer-panel-chat">
              <div className="chat-bar">
                {isChatHost || canTalk ? (
                  <button type="button" className="quiet chat-mute-btn" data-testid="chat-settings-toggle" aria-expanded={chatSwitchesOpen} aria-controls={chatSwitchesOpen ? 'chat-options' : undefined} onClick={() => setChatSwitchesOpen((o) => !o)}>
                    Chat settings
                  </button>
                ) : <span className="chat-bar-title">Table Chat</span>}
                <button
                  type="button"
                  id="mute-toggle"
                  data-testid="chat-mute-toggle"
                  className={`quiet chat-mute-btn${chatMuted ? ' muted' : ''}`}
                  aria-pressed={chatMuted}
                  onClick={toggleChatMute}
                >
                  <svg className="btn-icon" viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M3.5 8H6.5L10.5 4.8V15.2L6.5 12H3.5V8Z" />
                    {chatMuted ? (
                      <path d="M13 8L17 12M17 8L13 12" />
                    ) : (
                      <path d="M13.5 7.5C14.7 8.8 14.7 11.2 13.5 12.5M15.8 5.8C17.8 8.1 17.8 11.9 15.8 14.2" />
                    )}
                  </svg>
                  <span>{chatMuted ? 'Table chat muted' : 'Mute table chat'}</span>
                </button>
              </div>
              {chatSwitchesOpen && (isChatHost || canTalk) && (
                <div id="chat-options">
                  {isChatHost && <ChatSwitches tableId={tableId} token={token!} settings={chatSettings} />}
                  {canTalk && <voice.VoiceSettings figure={figureOf(seatList, activeSeatId, frame.figures)} muted={Boolean(settings().muted)} />}
                </div>
              )}
              <div ref={chatFeedRef} id="chat-feed" className="chat-feed" data-testid="chat-feed" role="log" aria-live="polite" aria-label="Table chat messages">
                {token === null ? (
                  <div className="chat-empty">
                    <p>Join a seat to use table chat and quick reactions.</p>
                    {canTakeSeat && (
                      <button type="button" className="primary chat-take-seat" data-testid="chat-take-seat" onClick={onTakeSeat}>
                        Take a seat
                      </button>
                    )}
                  </div>
                ) : shownMessages.length === 0 ? (
                  <p className="chat-empty">No messages yet. Say hello to the table.</p>
                ) : (
                  shownMessages.map((m) => {
                    const seatIndex = Math.max(0, seatList.indexOf(m.seat));
                    const mine = m.seat === activeSeatId;
                    const canAct = !mine && token !== null && !shared;
                    const personKey = `msg-${m.id}`;
                    const note = noteIn(m);
                    return (
                      <article
                        key={m.id}
                        className={`chat-msg${mine ? ' mine' : ''}`}
                        data-testid="chat-message"
                        data-seat={m.seat}
                        style={{ '--seat': `var(--bgc-seat-${seatIndex % SEAT_SHAPES.length})` } as CSSProperties}
                      >
                        <div className="chat-msg-head">
                          <span className="chat-msg-author">
                            <span className="shape" aria-hidden="true">{SEAT_SHAPES[seatIndex % SEAT_SHAPES.length]}</span>
                            {canAct ? (
                              <PersonName name={name(m.seat)} testId="chat-person" controls={`person-${personKey}`} open={openPerson === personKey} onToggle={() => setOpenPerson((k) => (k === personKey ? null : personKey))} />
                            ) : <span className="chat-msg-name">{name(m.seat)}</span>}
                          </span>
                          {m.team && <span className="tag tag-quiet" data-testid="chat-message-team">{m.team} only</span>}
                          <time className="chat-msg-time" dateTime={new Date(m.ts).toISOString()}>{formatChatTime(m.ts)}</time>
                        </div>
                        {note && voice ? <voice.ChatNote note={note} from={name(m.seat)} seat={m.seat} load={loadVoice} onTalk={voiceTalk} /> : <p className="chat-msg-text">{m.text}</p>}
                        {canAct && openPerson === personKey && (
                          <PersonActions id={`person-${personKey}`} name={name(m.seat)} seat={m.seat} people={people} onHidden={(what) => setHiddenNotice({ seat: m.seat, name: name(m.seat), what })}>
                            <ReportButton tableId={tableId} token={token} messageId={m.id} />
                          </PersonActions>
                        )}
                      </article>
                    );
                  })
                )}
              </div>
              {hiddenNotice && people.isHidden(hiddenNotice.seat) && (
                <div className="chat-hidden-notice" data-testid="chat-hidden-notice">
                  <span role="status">{hiddenNotice.name} {hiddenNotice.what}</span>
                  <button ref={undoHideRef} type="button" className="quiet" disabled={people.busy === hiddenNotice.seat} onClick={() => {
                    if (hiddenNotice.what === 'muted') people.setMuted(hiddenNotice.seat, false);
                    else void people.setBlocked(hiddenNotice.seat, false);
                  }}>Undo</button>
                </div>
              )}
              {people.error && drawerTab === 'chat' && <p className="msg chat-error" role="alert">{people.error}</p>}
              {chatError && <p className="msg chat-error" data-testid="chat-error" role="alert">{chatError}</p>}
              <div className="chat-footer">
                <div className="reaction-strip" role="group" aria-label="Quick reactions">
                  {QUICK_REACTIONS.map((r) => (
                    <button
                      key={r.id}
                      type="button"
                      className={`reaction-pill${r.tone === 'warn' ? ' warn' : ''}`}
                      data-testid={`reaction-${r.id}`}
                      aria-label={r.label}
                      title={r.label}
                      disabled={token === null || !online || Boolean(revoked)}
                      onClick={() => sendReaction(r.id)}
                    >
                      <ReactionIcon reaction={r.id} />
                    </button>
                  ))}
                </div>
                {/* Stays on the team once chosen, even when the game stops team chat: words meant for partners never go to everyone by themselves. */}
                {!chatSettings.reactionsOnly && token !== null && (frame?.teamChat || toTeam) && (
                  <div className="chat-to" role="group" aria-label="Send to">
                    <button type="button" className="quiet" data-testid="chat-to-table" aria-pressed={!toTeam} onClick={() => setToTeam(false)}>Table</button>
                    <button type="button" className="quiet" data-testid="chat-to-team" aria-pressed={toTeam} onClick={() => setToTeam(true)}>My team</button>
                  </div>
                )}
                {lobby?.pace ? <p className="chat-reactions-only" data-testid="chat-waits">Chat opens at the start</p> : chatSettings.reactionsOnly ? <p className="chat-reactions-only" data-testid="chat-reactions-only-label">Reactions only</p> : <form id="chat-form" className="chat-form" data-testid="chat-form" onSubmit={submitChat}>
                  <input
                    id="chat-input"
                    data-testid="chat-input"
                    type="text"
                    maxLength={CHAT_MAX_LENGTH}
                    value={chatDraft}
                    onChange={(e) => setChatDraft(e.target.value)}
                    placeholder={toTeam ? 'Write to your team…' : 'Write to the table…'}
                    aria-label={toTeam ? 'Team chat message' : 'Table chat message'}
                    disabled={token === null || !online || Boolean(revoked)}
                  />
                  <button
                    type="submit"
                    className="primary chat-send"
                    data-testid="chat-send"
                    disabled={token === null || !online || Boolean(revoked) || !chatDraft.trim()}
                  >
                    Send
                  </button>
                </form>}
              </div>
          </TabPanel>
          <TabPanel id="panel-rules" labelledBy="tab-rules" active={drawerTab === 'rules'} className="rules-panel" testId="rules-panel">
              <nav className="rule-pills" aria-label="Rulebook sections">
                {rulebook?.sections.map((sec) => (
                  <a
                    key={sec.id}
                    href={`#rule-${sec.id}`}
                    className={activeRuleSection === sec.id ? 'rule-pill active' : 'rule-pill'}
                    aria-current={activeRuleSection === sec.id ? 'location' : undefined}
                    onClick={(e) => {
                      e.preventDefault();
                      jumpToRuleSection(sec.id);
                    }}
                  >
                    {sec.label}
                  </a>
                ))}
              </nav>
              <div className="rule-cards">
                {rulesWaiting}
                {rulebook?.sections.map((sec) => {
                  const badge = sec.id === 'turn-phases' ? livePhaseBadge : sec.badge;
                  return (
                    <article key={sec.id} id={`rule-${sec.id}`} className="card rule-card">
                      <div className="rule-card-head">
                        <h3>{sec.label}</h3>
                        {badge && (
                          <span className="rule-badge" data-testid={sec.id === 'turn-phases' ? 'turn-phases-badge' : undefined}>
                            {badge}
                          </span>
                        )}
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
                  );
                })}
              </div>
          </TabPanel>
          <TabPanel
            id="panel-report"
            labelledBy="tab-report"
            active={drawerTab === 'report'}
            className="drawer-panel drawer-panel-report"
            tabIndex={token === null || Boolean(revoked) ? 0 : undefined}
          >
            <BugReport tableId={tableId} token={token} seq={frame?.seq ?? 0} revoked={Boolean(revoked)} />
          </TabPanel>
        </div>
        {summaryOpen && frame?.outcome && (() => {
          const { rows, hasScores } = buildStandings(frame.seats, frame.outcome, frame.teams);
          const level = levelLabel(frame.outcome);
          const winnerLabels = frame.outcome.winners.map((seat) => {
            if (seat === frame.seat && !effectiveBots.includes(seat)) return nickname || 'You';
            return name(seat);
          });
          const headline = side ? (side.won ? `${side.who} ${side.several ? 'win' : 'wins'}!` : `${side.who} loses`)
            : winnerLabels.length === 0
            ? 'Match complete'
            : winnerLabels.length === 1
              ? (winnerLabels[0] === 'You' ? 'You win!' : `${winnerLabels[0]} wins!`)
              : `${winnerLabels.join(' & ')} win!`;
          const moveCount = typeof info?.moves === 'number' ? info.moves : frame.log.length;
          const durationText = formatDuration(info?.durationMs);
          const metaParts = [
            ...(level ? [level] : []),
            `${moveCount} ${moveCount === 1 ? 'move' : 'moves'}`,
            ...(durationText ? [durationText] : []),
            ...(info?.changedOptions?.length ? [optionsText(info.changedOptions)] : []),
            ...(info?.gameName || gameTitle ? [info?.gameName || gameTitle!] : []),
          ];
          const names = Object.fromEntries(frame.seats.map((seat) => [seat, seat === frame.seat && !effectiveBots.includes(seat) ? nickname || 'You' : name(seat)]));
          const people = Object.fromEntries(frame.seats.filter((seat) => !effectiveBots.includes(seat) && names[seat] !== 'You').map((seat) => [seat, names[seat]]));
          // From the second game on. Until the table's own ending has been read, the score is the one it began with.
          const wins = info?.ended && info.session && info.session.games > 1 ? info.session.wins : null;
          const other = info && moreGames?.({ gameId, players: frame.seats.length, durationMs: info.durationMs ?? null });
          return (
            <div
              className="summary-backdrop"
              data-testid="summary-backdrop"
              onClick={(e) => {
                if (e.target === e.currentTarget) setSummaryDismissed(true);
              }}
            >
              <section
                ref={summaryRef}
                tabIndex={-1}
                role="dialog"
                aria-modal="true"
                aria-labelledby="summary-title"
                className="summary-dialog"
                data-testid="post-game-summary"
              >
                <div className="summary-head">
                  <div className="summary-head-copy">
                    <h2 id="summary-title">{headline}</h2>
                    <p className="summary-meta" data-testid="summary-meta">{metaParts.join(' · ')}</p>
                  </div>
                  <button
                    ref={summaryCloseRef}
                    type="button"
                    className="secondary summary-close"
                    data-testid="summary-close"
                    onClick={() => setSummaryDismissed(true)}
                  >
                    Close
                  </button>
                </div>
                {sharing && told && ShareBoard && match ? (
                  <ShareBoard told={told} match={match} get={getApi} people={people} winners={frame.outcome.winners} side={side} gameName={info?.gameName || gameTitle || 'Board game'} onBack={() => setSharing(false)} />
                ) : (<>
                <div className="summary-actions">
                  {canRematch && (
                    <button
                      type="button"
                      className="primary"
                      data-testid="summary-rematch"
                      aria-busy={rematchBusy || undefined}
                      disabled={rematchBusy}
                      onClick={() => void rematch()}
                    >
                      {rematchBusy ? 'Starting rematch…' : rematchTableId ? 'Join rematch' : 'Rematch'}
                    </button>
                  )}
                  {canRematch && !rematchTableId && (
                    <button type="button" className="secondary" data-testid="summary-swap" disabled={rematchBusy} onClick={() => void rematch(true)}>Swap seats</button>
                  )}
                  {canRematch && rematchEvent && <span className="summary-seats" data-testid="summary-seats">{rematchEvent.swapped ? 'Seats swapped' : 'Same seats'}</span>}
                  {other && <a className="btn secondary" data-testid="summary-other" href={other}>Something else</a>}
                  {canReplay && (told === undefined || told?.picture) && (
                    <button ref={shareButton} type="button" className="secondary" data-testid="summary-share" disabled={!told} onClick={() => setSharing(true)}>Share board</button>
                  )}
                </div>
                {/* What comes with the story goes below the actions, so it never moves a button under someone's finger. */}
                {told?.story && <p className="summary-how" data-testid="summary-how">{withNames(told.story.how, names)}</p>}
                <div className="summary-standings">
                  <table data-testid="summary-standings">
                    <thead>
                      <tr>
                        <th scope="col" className="col-rank">Rank</th>
                        <th scope="col">Player</th>
                        {hasScores && <th scope="col" className="col-score">Score</th>}
                        {wins && <th scope="col" className="col-score">Wins</th>}
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((row) => {
                        const isBot = effectiveBots.includes(row.seat);
                        const isYou = !isBot && row.seat === frame.seat;
                        const label = isYou
                          ? (nickname ? `${nickname} (you)` : 'You')
                          : name(row.seat);
                        return (
                          <tr
                            key={row.seat}
                            className={row.isWinner ? 'summary-winner-row' : undefined}
                            data-testid={`standing-${row.seat}`}
                            data-rank={row.rank}
                            data-winner={String(row.isWinner)}
                            style={{ '--seat': `var(--bgc-seat-${row.seatIndex % SEAT_SHAPES.length})` } as CSSProperties}
                          >
                            <td className="col-rank">{row.rank}</td>
                            <td>
                              <span className="summary-player">
                                <span className="shape" aria-hidden="true">{SEAT_SHAPES[row.seatIndex % SEAT_SHAPES.length]}</span>
                                <SeatFigure id={figureOf(frame.seats, row.seat, frame.figures)} place={row.seatIndex} bot={isBot} act={row.isWinner ? 'win' : 'lose'} />
                                <span className="summary-player-name">{label}</span>
                                {frame.teams?.[row.seat] && <span className="tag tag-quiet">{frame.teams[row.seat]}</span>}
                                {row.isWinner && <span className="summary-winner-pill">Winner</span>}
                              </span>
                              {told?.story?.best[row.seat] && <span className="summary-best" data-testid={`best-${row.seat}`}>{withNames(told.story.best[row.seat].text, names)}</span>}
                            </td>
                            {hasScores && (
                              <td className="col-score" data-testid={`standing-score-${row.seat}`}>
                                {row.score !== null ? `${row.score} pts` : '—'}
                              </td>
                            )}
                            {wins && <td className="col-score" data-testid={`standing-wins-${row.seat}`}>{wins[row.seat] ?? 0}</td>}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <TurningPoints told={canReplay ? told : null} names={names} moveOf={(seq) => frame.log.findIndex((e) => e.seq === seq) + 1 || null} onOpen={(move) => void startReplay(move)} />
                {canRate && token !== null && (
                  <div className="summary-feedback">
                    <Feedback tableId={tableId} token={token} compact rated={rated} onRated={() => setRated(true)} />
                  </div>
                )}
                </>)}
              </section>
            </div>
          );
        })()}
        {waiting && !arriving && (
          <WaitingLobby
            tableId={tableId}
            gameTitle={gameTitle}
            changed={info?.changedOptions}
            lobby={leftBots ? { ...lobby, bots: leftBots } : lobby}
            nickname={nickname}
            token={token}
            onFigure={chooseFigure}
            inert={overlayDrawer}
            actions={leftTable || revokedReason ? <a className="btn secondary" href="/queue">Back to your queue</a>
              : leaveConfirm ? (
                <>
                  <p className="leave-confirm-title">{lobby.pace ? 'Leave this table?' : 'Leave this table? A bot will take over your seat.'}</p>
                  <button type="button" className="danger" data-testid="lobby-confirm-leave" aria-busy={leaving || undefined} disabled={leaving} onClick={confirmLeave}>
                    {leaving ? 'Leaving…' : 'Confirm leave'}
                  </button>
                  <button type="button" className="secondary" data-testid="lobby-cancel-leave" disabled={leaving} onClick={() => setLeaveConfirm(false)}>
                    Stay at table
                  </button>
                </>
              ) : (
                <>
                  {token !== null && lobby.pace ? (
                    <WaitingActions tableId={tableId} lobby={lobby} nickname={nickname} filling={startingMatch} onFill={isLobbyHost(lobby) ? startWithBots : undefined} onProblem={setMessage} />
                  ) : token !== null && isLobbyHost(lobby) && (
                    <button type="button" className="secondary" data-testid="start-with-bots" aria-busy={startingMatch || undefined} disabled={startingMatch} onClick={startWithBots}>
                      {startingMatch ? 'Starting…' : lobbyOpenSeats > 0 ? 'Start with bots' : 'Start match'}
                    </button>
                  )}
                  {canTakeSeat && (
                    <button type="button" className="primary" data-testid="lobby-take-seat" onClick={onTakeSeat}>Take a seat</button>
                  )}
                  {canLeave && (
                    <button type="button" className="quiet lobby-leave" data-testid="lobby-leave" onClick={() => setLeaveConfirm(true)}>Leave table</button>
                  )}
                </>
              )}
          />
        )}
        {picture && (waiting || !ready) && <div className="stage-picture" aria-hidden="true">{picture}</div>}
        {/* Loaded while the table still waits for players, so the match opens on a board. */}
        {info ? (
          <GameFrame frameRef={frameEl} src={info.frameUrl} page={info.page} onLoad={onFrameLoad}
            loading={waiting ? 'waiting' : ready ? undefined : 'game'}
            inert={overlayDrawer || summaryOpen || waiting || !ready || closed}
            style={fits ? undefined : { height: content }} />
        ) : loadError ? (
          <div className="load-error-wrap" inert={overlayDrawer || summaryOpen}>
            <section className="card load-error" data-testid="table-load-error" role="alert">
              <h2>Could not load this table</h2>
              <p>{loadError}</p>
              <div className="load-error-actions">
                <button
                  type="button"
                  className="primary"
                  aria-busy={retryingLoad || undefined}
                  disabled={retryingLoad}
                  onClick={retryLoad}
                >
                  {retryingLoad ? 'Retrying…' : 'Retry'}
                </button>
                <a className="btn secondary" href="/queue">Your turn queue</a>
              </div>
            </section>
          </div>
        ) : null}
        {closed && (
          <div className="load-error-wrap" inert={overlayDrawer}>
            <section className="card load-error" data-testid="table-closed" aria-labelledby="closed-title">
              <h2 id="closed-title">{revokedKind === 'released' ? 'Your seat was given up' : revokedKind === 'closed' ? 'This table is closed' : 'This game was withdrawn'}</h2>
              <p>{revokedReason}</p>
              <div className="load-error-actions">
                <a className="btn secondary" href="/queue">Your turn queue</a>
              </div>
            </section>
          </div>
        )}
        {(info || !loadError) && arrival?.(info)}
        {lesson && !revokedReason && <Suspense><LessonPanel tableId={tableId} linkToken={info?.linkToken} gameTitle={gameTitle} onPoint={pointAt}
          legal={frame?.legalMoves ?? []} clearMessage={() => setMessage('')} suggest={frame ? move => setPicked({ seq: frame.seq, move, lapsed: false }) : undefined} inert={overlayDrawer} /></Suspense>}
        <div className="live" aria-live="assertive" inert={overlayDrawer}>
          {rematchError ? (
            <RecoveryPanel error={rematchError} linkToken={info?.linkToken} audience="player" onDismiss={() => setRematchError(null)} />
          ) : message && (
            <div className="msg" data-testid="message" role="alert">
              <span className="msg-text">{message}</span>
              <button type="button" className="quiet msg-dismiss" aria-label="Dismiss message" onClick={() => setMessage('')}>
                Dismiss
              </button>
            </div>
          )}
          {replayStatus && !rematchError && (
            <div className="msg notice replay-status-banner" data-testid="replay-status" role="status">
              <span>{replayStatus}</span>
              <button type="button" className="quiet msg-dismiss" aria-label="Dismiss replay notice" onClick={() => setReplayStatus('')}>
                Dismiss
              </button>
            </div>
          )}
          {!rematchError && !message && timeoutNotice && <p className="msg notice" data-testid="timeout-notice" role="alert">{timeoutNotice}</p>}
          {storageRestricted && token !== null && !shared && !info?.linked && (
            <div className="storage-warn" data-testid="storage-warning" role="alert">
              <p>{local ? 'This browser is not saving this game. It ends when you close the tab.' : 'Browser storage is restricted in this window. Copy your seat link before closing this tab so you keep your seat.'}</p>
              {!local && <button type="button" className="primary" onClick={mintOwnSeatLink} disabled={recoveryBusy === 'self'}>
                {recoveryBusy === 'self' ? 'Creating link…' : recovery && recovery.seat === frame?.seat && recovery.copied ? `Copied (${recovery.code})` : 'Copy seat link'}
              </button>}
            </div>
          )}
        </div>
        {reactionToast && !chatMuted && !people.isHidden(reactionToast.seat) && (
          <div className="reaction-toast-wrap" id="reaction-toast" data-testid="reaction-toast" role="status" aria-live="polite" inert={overlayDrawer}>
            <div className="reaction-toast">
              <span className={`reaction-toast-icon${REACTION_BY_ID[reactionToast.reaction]?.tone === 'warn' ? ' warn' : ''}`} aria-hidden="true">
                <ReactionIcon reaction={reactionToast.reaction} />
              </span>
              <span className="reaction-toast-text">
                {name(reactionToast.seat)} reacted with {REACTION_BY_ID[reactionToast.reaction]?.phrase ?? reactionToast.reaction}
              </span>
              <button type="button" className="quiet reaction-toast-close" aria-label="Dismiss reaction" onClick={dismissReactionToast}>
                <svg className="btn-icon" viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                  <path d="M4 4l8 8M12 4L4 12" />
                </svg>
              </button>
            </div>
          </div>
        )}
      </div>
      {local && !lesson && !revokedReason && !replayMode && !summaryOpen && !overlayDrawer && <BackToLesson tableId={tableId} />}
      {showBottomBar && (
        replayMode ? (
          <Suspense><ReplayBar
            onBranch={info && !shared && !revokedReason ? () => {
              setReplayPlaying(false);
              setBranching(true);
              setReplayStatus('');
              void tryReplay(info, replayIndex, nickname, frame?.seat ?? null).then(id => goToTable(id), error => {
                setReplayStatus(error.message);
                setBranching(false);
              });
            } : undefined}
            practiceTable={local && !info?.whatIf && !shared && !revokedReason ? tableId : undefined}
            onPause={() => setReplayPlaying(false)}
            moveIndex={replayIndex}
            totalMoves={replayTotal}
            options={optionsText(info?.changedOptions)}
            playing={replayPlaying}
            seeking={replaySeeking || !!replayStatus}
            speed={replaySpeed}
            inert={branching || overlayDrawer || summaryOpen}
            onFirst={() => { setReplayPlaying(false); void seekReplay(0); }}
            onPrev={() => { setReplayPlaying(false); void seekReplay(replayIndex - 1); }}
            onTogglePlay={toggleReplayPlay}
            onNext={() => { setReplayPlaying(false); void seekReplay(replayIndex + 1); }}
            onLast={() => { setReplayPlaying(false); void seekReplay(replayTotal); }}
            onSeek={(idx) => { setReplayPlaying(false); void seekReplay(idx); }}
            onSpeedChange={setReplaySpeed}
            onExit={exitReplay}
          /></Suspense>
        ) : (
          <div className="actionbar" role="toolbar" aria-label={canTalk ? 'Table actions' : 'Turn actions'} inert={overlayDrawer || summaryOpen}>
            {sharedBar}
            {!actionsUp && (turnBelow && turnButtons ? (
              <div className="turn-dock" data-ready={confirmReady || busy || undefined} data-undo={frame?.canUndo || undefined} data-large={textPct > 100 || undefined}>
                {turnButtons}
                {/* The header's status says it to a screen reader. */}
                <p className="turn-note" data-testid="turn-note" aria-hidden="true">{split && (split.note || 'Choose a move')}</p>
              </div>
            ) : turnButtons)}
            {canTalk && (
              <voice.TalkBar
                key={tableId}
                Figure={SeatFigure}
                figure={figureOf(seatList, activeSeatId, frame.figures)}
                arrived={(info?.blocked === undefined ? [] : voiceArrived).filter((m) => !people.isHidden(m.seat)).map((m) => ({ note: noteIn(m)!, seat: m.seat, from: name(m.seat), figure: figureOf(seatList, m.seat, frame.figures), place: Math.max(0, seatList.indexOf(m.seat)) }))}
                onHeard={(id) => setVoiceArrived((all) => all.filter((m) => m.id !== id))}
                send={(note) => sendNote(tableId, token!, note)}
                load={loadVoice}
                newId={newId}
                onTalk={voiceTalk}
                onRecording={(on) => gestures.current?.holding(on, 'talk')}
                onSettings={() => {
                  setDrawerTab('chat');
                  setChatSwitchesOpen(true);
                  setDrawer(true);
                }}
                covered={overlayDrawer || summaryOpen}
                teamOnly={toTeam}
                muted={Boolean(settings().muted)}
              />
            )}
          </div>
        )
      )}
    </div>
  );
}

/** The table's host: whoever holds its first seat that isn't a bot's. */
const isLobbyHost = (lobby: LobbyState, seat = lobby.seat) => seat !== null && seat === (lobby.host ?? lobby.seats.find((s) => !lobby.bots.includes(s)));

/** The table before its match: who has joined, and the invite for the rest. The match starts when every seat is filled. */
function WaitingLobby({ tableId, gameTitle, changed, lobby, nickname, token, onFigure, actions, inert }: {
  tableId: string;
  gameTitle: string | null;
  changed: ChangedOption[] | undefined;
  lobby: LobbyState;
  nickname: string;
  token: string | null;
  onFigure: (id: FigureId) => void;
  actions: ReactNode;
  inert: boolean;
}) {
  const seats: TableSeatInfo[] = lobby.seats.map((seat) => ({ seat, bot: lobby.bots.includes(seat), nickname: lobby.seatNames[seat] ?? null }));
  const filled = seats.filter((s) => s.bot || s.nickname).length;
  return (
    <section className="dock" data-testid="waiting-lobby" aria-labelledby="lobby-title" inert={inert}>
      <h2 id="lobby-title" className="dock-title">{gameTitle ?? 'Waiting for players'}</h2>
      <p className="dock-status" role="status">{lobby.pace && filled < 2 ? 'Nobody else yet' : `${filled} of ${seats.length} seats taken`}</p>
      <ChangedOptions changed={changed} />
      <ul className="lobby-seats" aria-label="Seats">
        {seats.map(({ seat, bot, nickname: joined }, i) => {
          const mine = token !== null && !bot && seat === lobby.seat;
          return (
            <li
              key={seat}
              className={`lobby-seat${bot || joined ? '' : ' open'}`}
              data-testid="seat"
              data-seat={seat}
              data-bot={String(bot)}
              style={{ '--seat': `var(--bgc-seat-${i % SEAT_SHAPES.length})` } as CSSProperties}
            >
              <span className="lobby-shape" aria-hidden="true">{SEAT_SHAPES[i % SEAT_SHAPES.length]}</span>
              {(bot || joined) && <SeatFigure id={figureOf(lobby.seats, seat, lobby.figures)} place={i} bot={bot} act={bot ? undefined : 'wave'} />}
              <span className="lobby-seat-name">
                {bot ? `Bot ${lobby.bots.indexOf(seat) + 1}` : mine ? `${joined || nickname || 'You'} (you)` : joined || 'Open seat'}
              </span>
              {joined && isLobbyHost(lobby, seat) && <span className="lobby-badge">Host</span>}
            </li>
          );
        })}
      </ul>
      {/* Whoever waits for strangers needs what to do meanwhile first; friends can still come. */}
      {lobby.pace && <div className="lobby-actions">{actions}</div>}
      {lobby.pace
        ? <details className="dock-recover lobby-invite"><summary>Invite a friend</summary><Invite tableId={tableId} info={{ seats }} gameTitle={gameTitle} /></details>
        : <Invite tableId={tableId} info={{ seats }} gameTitle={gameTitle} />}
      {token !== null && lobby.seat && <FigureChoice id={figureOf(lobby.seats, lobby.seat, lobby.figures)} place={lobby.seats.indexOf(lobby.seat)} onChoose={onFigure} />}
      {!lobby.pace && <div className="lobby-actions">{actions}</div>}
    </section>
  );
}

function getFocusable(container: HTMLElement): HTMLElement[] {
  return Array.from(
    container.querySelectorAll<HTMLElement>(
      'a[href], summary, button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])',
    ),
  ).filter((el) => {
    // An inactive tab is a button the Tab key skips (roving tabindex), so it can't be the trap's edge.
    if (el.tabIndex < 0) return false;
    if (el.hasAttribute('hidden') || el.closest('[hidden], [inert], details:not([open]) > :not(summary)')) return false;
    const style = getComputedStyle(el);
    return style.display !== 'none' && style.visibility !== 'hidden' && el.getClientRects().length > 0;
  });
}

function useMedia(query: string) {
  const [on, setOn] = useState(() => matchMedia(query).matches);
  useEffect(() => {
    const m = matchMedia(query);
    const change = () => setOn(m.matches);
    change(); // the query itself may have changed
    m.addEventListener('change', change);
    return () => m.removeEventListener('change', change);
  }, [query]);
  return on;
}

/** Always-available mid-game bug report form: posts to POST /tables/:id/reports with the current move sequence. */
function BugReport({ tableId, token, seq, revoked }: { tableId: string; token: string | null; seq: number; revoked: boolean }) {
  const [category, setCategory] = useState<'rules' | 'display' | 'softlock' | 'other'>('rules');
  const [note, setNote] = useState('');
  const [state, setState] = useState<'open' | 'busy' | 'sent'>('open');
  const [error, setError] = useState('');

  if (token === null || revoked) {
    return (
      <section className="card bug-report" data-testid="bug-report-unseated">
        <h3>Report a bug</h3>
        <p>Take a seat at this table to attach a mid-game bug report with your current move sequence.</p>
      </section>
    );
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!note.trim()) return;
    setState('busy');
    setError('');
    const r = await api('POST', `/tables/${tableId}/reports`, { token, category, note: note.trim(), seq });
    if (r.error) {
      setError(r.error);
      setState('open');
    } else {
      setNote('');
      setState('sent');
    }
  };

  return (
    <form className="card form bug-report" data-testid="bug-report-form" onSubmit={submit}>
      <h3>Report a rules or match bug</h3>
      <p className="bug-report-meta">Move #{seq} will be attached automatically without interrupting your match.</p>
      {state === 'sent' && (
        <p className="bug-report-sent" data-testid="bug-report-sent" role="status">
          Report sent to the creator. You can keep playing or submit another report if needed.
        </p>
      )}
      <label htmlFor="bug-report-category">Category</label>
      <select
        id="bug-report-category"
        data-testid="bug-report-category"
        value={category}
        onChange={(e) => setCategory(e.target.value as 'rules' | 'display' | 'softlock' | 'other')}
      >
        <option value="rules">Rules glitch or ambiguity</option>
        <option value="display">Display / layout error</option>
        <option value="softlock">Softlock / stuck turn</option>
        <option value="other">Other issue</option>
      </select>
      <label htmlFor="bug-report-note">What happened? ({note.length}/1000)</label>
      <textarea
        id="bug-report-note"
        data-testid="bug-report-note"
        required
        maxLength={1000}
        rows={4}
        value={note}
        onChange={(e) => setNote(e.target.value)}
        placeholder="Describe the rules glitch, softlock, or display error..."
      />
      <button type="submit" className="primary" data-testid="bug-report-submit" disabled={state === 'busy' || !note.trim()}>
        {state === 'busy' ? 'Sending…' : 'Send bug report'}
      </button>
      {error && <p className="msg" role="alert">{error}</p>}
    </form>
  );
}

/** End-of-match feedback (R-6): one rating per seat, shown once the game is over. */
function Feedback({ tableId, token, compact, rated, onRated }: { tableId: string; token: string; compact?: boolean; rated?: boolean; onRated?: () => void }) {
  const [rating, setRating] = useState(''); // starts unset, so pressing send alone never gives a score
  const [comment, setComment] = useState('');
  const [state, setState] = useState<'open' | 'busy' | 'sent'>(rated ? 'sent' : 'open');
  const [error, setError] = useState('');
  useEffect(() => {
    if (rated) setState('sent');
  }, [rated]);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setState('busy');
    const r = await api('POST', `/tables/${tableId}/feedback`, { token, rating: Number(rating), comment });
    setError(r.error ?? '');
    if (r.error) {
      setState('open');
    } else {
      setState('sent');
      onRated?.();
    }
  };
  if (state === 'sent') return <p className={`card feedback${compact ? ' feedback-compact' : ''}`} data-testid="feedback-sent" role="status">Thanks: the creator will see your rating.</p>;
  return (
    <form className={`card form feedback${compact ? ' feedback-compact' : ''}`} data-testid="feedback-form" onSubmit={submit}>
      <h3>Rate this game</h3>
      <label htmlFor="feedback-rating">Rating</label>
      <select id="feedback-rating" data-testid="feedback-rating" value={rating} onChange={(e) => setRating(e.target.value)}>
        <option value="" disabled>Choose</option>
        {['5 – loved it', '4', '3', '2', '1 – did not enjoy it'].map((t) => <option key={t} value={t[0]}>{t}</option>)}
      </select>
      <label htmlFor="feedback-comment">Comment for the creator (optional)</label>
      <textarea id="feedback-comment" data-testid="feedback-comment" maxLength={1000} rows={compact ? 2 : 3} value={comment} onChange={(e) => setComment(e.target.value)} />
      <button className="primary" data-testid="feedback-submit" disabled={!rating || state === 'busy'}>Send rating</button>
      {error && <p className="msg" role="alert">{error}</p>}
    </form>
  );
}

export function Invite({ tableId, info, gameTitle }: { tableId: string; info: { seats: TableSeatInfo[] } | null; gameTitle?: string | null }) {
  const url = `${location.origin}/t/${tableId}`;
  const [copied, setCopied] = useState(false);
  const [copyFallback, setCopyFallback] = useState(false);
  const urlInputRef = useRef<HTMLInputElement>(null);
  const resetTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => () => clearTimeout(resetTimer.current), []);

  const showFallback = () => {
    setCopied(false);
    setCopyFallback(true);
    requestAnimationFrame(() => {
      urlInputRef.current?.focus();
      urlInputRef.current?.select();
    });
  };

  const copyLink = async () => {
    clearTimeout(resetTimer.current);
    if (!navigator.clipboard?.writeText) {
      showFallback();
      return;
    }
    try {
      await navigator.clipboard.writeText(url);
      setCopyFallback(false);
      setCopied(true);
      resetTimer.current = setTimeout(() => setCopied(false), 2000);
    } catch {
      showFallback();
    }
  };

  // A phone's own share sheet reaches the chat the friends are in. A desktop has the chat open beside this window, so there copying is quicker.
  const touch = useMedia('(pointer: coarse)');
  const canShare = touch && typeof navigator.share === 'function';
  const roomForQr = useMedia('(min-width: 720px)');
  const share = () => navigator.share({ title: gameTitle ? `Play ${gameTitle}` : 'Board Game Commons', url }).catch((e: unknown) => {
    if (!(e instanceof DOMException && e.name === 'AbortError')) void copyLink();
  });
  const availability = inviteAvailability(info?.seats ?? null);

  return (
    <section className="card invite" data-testid="invite">
      <h2>Invite players</h2>
      <p className="invite-status" data-testid="invite-status">{availability.message}</p>
      {availability.canInvite && (
        <>
          <div className="invite-send">
            {canShare && <button type="button" className="primary" data-testid="invite-share" onClick={share}>Share link</button>}
            <button type="button" className={canShare ? 'secondary' : 'primary'} data-testid="invite-copy" onClick={copyLink}>
              {copied ? 'Copied' : 'Copy link'}
            </button>
          </div>
          {copyFallback ? (
            <div className="invite-fallback">
              <input
                ref={urlInputRef}
                type="text"
                readOnly
                value={url}
                aria-label="Invite link"
                className="invite-url-input"
                onFocus={(e) => e.currentTarget.select()}
              />
              <p className="invite-hint" role="status">Clipboard unavailable. Copy the selected link above.</p>
            </div>
          ) : (
            <p className="url">{url}</p>
          )}
          <details className="invite-qr" open={roomForQr}>
            <summary>QR code</summary>
            <img data-testid="invite-qr" src={apiUrl(`/qr?data=${encodeURIComponent(url)}`)} width={168} height={168} loading="lazy" alt="QR code of the invite link" />
          </details>
        </>
      )}
    </section>
  );
}
