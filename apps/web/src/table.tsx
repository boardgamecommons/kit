// A seated table: one WebSocket per seat, the game frame in a sandboxed iframe, and the platform's
// TurnPhaseBanner, seats, ActionBar (confirm, UndoConfirmGuard, rematch), ActionLog and invite (PRD §9).
// The table fills the viewport and never scrolls (ADR 0005 (b)5); seats, moves and invite live in a drawer.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent, type ReactNode, type SyntheticEvent } from 'react';
import { createPortal } from 'react-dom';
import { CHAT_HISTORY_LIMIT, CHAT_MAX_LENGTH, HOST_PROTOCOL_VERSIONS, INIT, SEAT_SHAPES, agreeProtocol, legalIndex, type ChatMessage, type ClientMessage, type Frame, type GameEvent, type HudInfo, type HudTool, type Init, type Json, type Platform, type ReactionEvent, type ReactionId, type ServerMessage, type ToFrame, type ToGame, type ToShell } from '@boardgamecommons/core';
import { api, apiUrl, isStorageFailed, joinTable, removeSeat, saveSettings, settings, updateSeatMeta, wsUrl, type ApiError } from './store.ts';
import { isCapError, RecoveryPanel } from './recovery.tsx';
import { computeSkewMs, formatCountdown, isLowTime, notifyTurn, playTurnChime, remainingTurnMs } from './turn-clock.ts';
import { inviteAvailability, type TableSeatInfo } from './seats.ts';
import { onFrame, onKeep, posted, type Picked } from './pick.ts';
import { mergeFrameMessage, mergeSpectatorFrame, shouldAckMove } from './frame-sync.ts';
import { describe } from './log.ts';
import { liveTurnPhaseBadge, rulebookFor, type RuleSectionId } from './rules.ts';
import { createReplayClient, type ReplayClient } from './replay-client.ts';
import type { ReplayPayload } from './replay-engine.ts';
import { ReplayBar, type ReplaySpeed } from './replay-bar.tsx';
import { MOVE_LOG_PAGE_SIZE, queryMoveLog, type LogSortOrder, type PublicLogEntry } from './move-log.ts';

const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
const REACTION_TOAST_MS = 3000;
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

/** The seat's live frame. A move stays unacknowledged until the log shows it or the server refuses it,
 * and is resent with the same clientMoveId on every reconnect; the room applies an id once (T-5). */
function useSeat(
  tableId: string,
  token: string | null,
  handlers?: { onChat?: (msg: ChatMessage) => void; onReaction?: (event: ReactionEvent) => void },
) {
  const [frame, setFrame] = useState<Frame | null>(null);
  const [skewMs, setSkewMs] = useState(0);
  const [message, setMessage] = useState('');
  const [chatError, setChatError] = useState('');
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [revoked, setRevoked] = useState('');
  const [rematch, setRematch] = useState<{ tableId: string; initiatedBy: string } | null>(null);
  const [online, setOnline] = useState(true);
  const [busy, setBusy] = useState(false);
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;
  const s = useRef({ ws: null as WebSocket | null, unacked: null as null | { msg: ClientMessage & { t: 'move' }; seq: number }, frame: null as Frame | null });

  useEffect(() => {
    setRematch(null);
    let stopped = false;
    setChatMessages([]);
    setChatError('');
    const st = s.current;
    let delay = 250;
    let timer: ReturnType<typeof setTimeout>;
    const ack = () => {
      st.unacked = null;
      setBusy(false);
    };
    const open = () => {
      const ws = new WebSocket(wsUrl(tableId, token));
      st.ws = ws;
      ws.onopen = () => {
        delay = 250;
        setOnline(true);
        if (st.unacked) ws.send(JSON.stringify(st.unacked.msg));
      };
      ws.onmessage = (e) => {
        const m = JSON.parse(e.data) as ServerMessage;
        if (m.t === 'frame') {
          if (shouldAckMove(st.unacked, m.frame)) ack();
          if (typeof m.frame.serverNowMs === 'number') setSkewMs(computeSkewMs(m.frame.serverNowMs));
          const merged = mergeFrameMessage(st.frame, m);
          if (merged.resync) {
            if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ t: 'sync' }));
            return;
          }
          st.frame = merged.frame;
          setFrame(merged.frame);
        } else if (m.t === 'chat-history') {
          setChatMessages(m.messages.slice(-CHAT_HISTORY_LIMIT));
        } else if (m.t === 'chat') {
          setChatMessages((prev) => (prev.some((x) => x.id === m.message.id) ? prev : [...prev, m.message].slice(-CHAT_HISTORY_LIMIT)));
          handlersRef.current?.onChat?.(m.message);
        } else if (m.t === 'reaction') {
          handlersRef.current?.onReaction?.(m.event);
        } else if (m.t === 'error') {
          if (st.unacked && st.unacked.msg.clientMoveId === m.clientMoveId) ack();
          if (m.clientMessageId) setChatError(m.error);
          else setMessage(m.error);
        } else if (m.t === 'revoked') {
          stopped = true;
          setRevoked(m.reason);
        } else if (m.t === 'rematch') {
          setRematch({ tableId: m.tableId, initiatedBy: m.initiatedBy });
        }
      };
      ws.onclose = (ev) => {
        if (stopped || ev.code === 4410) return;
        setOnline(false);
        if (ev.code === 4403) {
          stopped = true;
          setMessage('Your seat link was rotated on another device. Use a recovery link to rejoin.');
          return;
        }
        timer = setTimeout(open, delay);
        delay = Math.min(delay * 2, 4000);
      };
    };
    open();
    return () => {
      stopped = true;
      clearTimeout(timer);
      st.ws?.close();
    };
  }, [tableId, token]);

  const send = useCallback((msg: ClientMessage) => {
    if (token === null && msg.t !== 'sync') return;
    const st = s.current;
    if (msg.t === 'chat') setChatError('');
    else setMessage('');
    if (msg.t === 'move') {
      st.unacked = { msg, seq: st.frame?.seq ?? 0 };
      setBusy(true);
    }
    if (st.ws?.readyState === WebSocket.OPEN) st.ws.send(JSON.stringify(msg));
  }, [token]);
  return { frame, skewMs, message, setMessage, chatMessages, chatError, setChatError, revoked, rematch, online, busy, send };
}

type Info = { versionId: string; gameName?: string | null; linkToken: string; frameUrl: string; turnSeconds: number | null; rematchTableId?: string | null; revoked?: string | null; seats: TableSeatInfo[] };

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

export function Table({ tableId, token, rematchToken, nickname, sharedAction, shared, onTakeSeat, onGameName }: {
  tableId: string; token: string | null; rematchToken?: string | null; nickname: string; sharedAction?: (frame: Frame | null) => ReactNode; shared?: boolean; onTakeSeat?: () => void; onGameName?: (name: string) => void;
}) {
  const [drawerTab, setDrawerTab] = useState<'table' | 'chat' | 'rules' | 'report'>('table');
  const [unreadCount, setUnreadCount] = useState(0);
  const [chatMuted, setChatMuted] = useState<boolean>(() => readSessionMute());
  const [chatDraft, setChatDraft] = useState('');
  const [reactionToast, setReactionToast] = useState<ReactionEvent | null>(null);
  const reactionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const chatFeedRef = useRef<HTMLDivElement>(null);
  const chatViewStateRef = useRef({ drawerOpen: false, drawerTab: 'table' as 'table' | 'chat' | 'rules' | 'report', chatMuted: false, mySeat: null as string | null });

  const handleIncomingChat = useCallback((msg: ChatMessage) => {
    const st = chatViewStateRef.current;
    if (!(st.drawerOpen && st.drawerTab === 'chat') && msg.seat !== st.mySeat) {
      setUnreadCount((c) => c + 1);
    }
  }, []);

  const handleIncomingReaction = useCallback((event: ReactionEvent) => {
    if (chatViewStateRef.current.chatMuted) return;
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

  const { frame, skewMs, message, setMessage, chatMessages, chatError, setChatError, revoked, rematch: rematchEvent, online, busy, send } = useSeat(tableId, token, {
    onChat: handleIncomingChat,
    onReaction: handleIncomingReaction,
  });
  const [info, setInfo] = useState<Info | null>(null);
  const rawGame = (info?.versionId ?? frame?.version)?.split('@')[0]?.trim();
  const gameTitle = rawGame ? rawGame.split(/[-_]+/).filter(Boolean).map((p) => p[0].toUpperCase() + p.slice(1)).join(' ') : null;
  const infoRef = useRef<Info | null>(null);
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
  const [outdated, setOutdated] = useState(false); // the game speaks no Host protocol version this shell does
  const [drawer, setDrawer] = useState<boolean | null>(null); // null: open while seats are empty or the game is over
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
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [timeoutNotice, setTimeoutNotice] = useState('');
  // Full public move log (GET /api/v1/tables/:id/log) + search, seat filter, sort, and pagination.
  const [fullLog, setFullLog] = useState<PublicLogEntry[] | null>(null);
  const [logLoading, setLogLoading] = useState(false);
  const [logError, setLogError] = useState('');
  const [logQuery, setLogQuery] = useState('');
  const [logSeat, setLogSeat] = useState<string>('all');
  const [logOrder, setLogOrder] = useState<LogSortOrder>('newest');
  const [logVisibleCount, setLogVisibleCount] = useState(MOVE_LOG_PAGE_SIZE);
  const lastFetchedLogSeqRef = useRef<number>(-1);
  const activeMoveRowRef = useRef<HTMLButtonElement | null>(null);

  // Post-match visual replay state (Web Worker + ReplayBar).
  const [replayMode, setReplayMode] = useState(false);
  const [replayLoading, setReplayLoading] = useState(false);
  const [replaySeeking, setReplaySeeking] = useState(false);
  const [replayStatus, setReplayStatus] = useState('');
  const [replayUnavailable, setReplayUnavailable] = useState<string | null>(null);
  const [replayPayload, setReplayPayload] = useState<ReplayPayload | null>(null);
  const [replayFrame, setReplayFrame] = useState<Frame | null>(null);
  const [replayIndex, setReplayIndex] = useState(0);
  const [replayTotal, setReplayTotal] = useState(0);
  const [replayPlaying, setReplayPlaying] = useState(false);
  const [replaySpeed, setReplaySpeed] = useState<ReplaySpeed>(1);
  const replayClientRef = useRef<ReplayClient | null>(null);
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
    replayClientRef.current?.terminate();
    replayClientRef.current = null;
  }, []);
  useEffect(() => {
    const syncPanel = () => setSettingsOpen(Boolean(document.querySelector('details.settings[open], dialog[open]')));
    syncPanel();
    window.addEventListener('bgc:panel', syncPanel);
    return () => window.removeEventListener('bgc:panel', syncPanel);
  }, []);
  useEffect(() => {
    const onOpenHelp = (ev: Event) => {
      const detail = (ev as CustomEvent<{ tab?: 'rules' | 'report'; handled?: boolean }>).detail;
      if (detail) detail.handled = true;
      setDrawerTab(detail?.tab === 'report' ? 'report' : 'rules');
      setDrawer(true);
    };
    window.addEventListener('bgc:open-help', onOpenHelp);
    return () => window.removeEventListener('bgc:open-help', onOpenHelp);
  }, []);

  useEffect(() => {
    // Refetched on each move AND polled while open seats exist so nicknames & open-seat badges stay live before Move 1.
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const fetchInfo = async () => {
      const r = await api('GET', `/tables/${tableId}`);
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
  }, [tableId, frame?.seq, loadAttempt, setMessage]);

  // Full viewport (ADR 0005 (b)5): the game frame fills the play area and the page never scrolls. A game whose
  // document is taller than that area (one not yet laid out for the viewport) gets the old flow instead: the frame
  // grows to its content and the page scrolls, so nothing is ever cut off.
  const frameEl = useRef<HTMLIFrameElement>(null);
  const [flow, setFlow] = useState(false);
  // Frames can adopt the header on compact screens as well as in the roomier layouts.
  const wideActions = useMedia('(min-width: 600px), (max-height: 500px)');
  const frameConfirm = hudInfo?.actions === 'header-with-frame-confirm';
  const headerActions = hudInfo?.actions === 'header' || frameConfirm;
  // Game over drops the frame's header actions, so Rematch goes back to the thumb bar on compact portrait.
  const actionsUp = wideActions || (headerActions && !frame?.outcome);
  const roomy = useMedia('(min-width: 1024px) and (min-height: 600px)');
  const wideDrawer = useMedia('(min-width: 1024px)');
  const wideTools = useMedia('(min-width: 960px) and (min-height: 500px)');
  const inlineTools = wideTools && textPct <= 100;
  const fits = !flow;
  useEffect(() => {
    document.documentElement.classList.toggle('immersive', fits);
    return () => document.documentElement.classList.remove('immersive');
  }, [fits]);
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  useEffect(() => setSlot(document.getElementById('top-slot')), []);

  // A chosen move lapses with the frame it was chosen on, unless the game keeps it.
  useLayoutEffect(() => {
    if (frame) setPicked((was) => onFrame(was, frame));
  }, [frame]);
  const { pending, lapsed } = frame ? posted(onFrame(picked, frame), frame) : { pending: null };
  const openSeats = info?.seats.filter((x) => !x.bot && x.nickname === null).length ?? 0;
  // At the end the game shows its own result: open the drawer only where it leaves the table in view.
  const drawerOpen = drawer ?? (!shared && (openSeats > 0 || (!!frame?.outcome && roomy)));
  const overlayDrawer = drawerOpen && !wideDrawer;
  chatViewStateRef.current = { drawerOpen, drawerTab, chatMuted, mySeat: frame?.seat ?? null };
  useEffect(() => {
    if (drawerOpen && drawerTab === 'chat') setUnreadCount(0);
  }, [drawerOpen, drawerTab]);
  useEffect(() => {
    if (drawerOpen && drawerTab === 'chat' && chatFeedRef.current) {
      chatFeedRef.current.scrollTop = chatFeedRef.current.scrollHeight;
    }
  }, [drawerOpen, drawerTab, chatMessages.length]);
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
    send({ t: 'chat', text, clientMessageId: newId() });
    setChatDraft('');
  };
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
  const shellPanelOpen = drawerOpen || settingsOpen || toolsOpen;
  const activeFrame = replayMode && replayFrame ? replayFrame : frame;
  const activePending = replayMode ? null : pending;
  const activeLapsed = replayMode ? undefined : lapsed;
  const latest = useRef({ frame: activeFrame, pending: activePending, lapsed: activeLapsed, busy, shellPanelOpen, replayMode });
  latest.current = { frame: activeFrame, pending: activePending, lapsed: activeLapsed, busy, shellPanelOpen, replayMode };
  const post = () => latest.current.frame && port.current?.postMessage({ t: 'frame', frame: latest.current.frame, pending: latest.current.pending, lapsed: latest.current.lapsed } satisfies ToGame);
  useEffect(() => void post(), [activeFrame, activePending, activeLapsed]);
  // The frame applies the player's settings and platform tokens itself (sdk.ts connectToShell); changes reach an open table live.
  const postSettings = () => {
    const s = settings();
    setTextPct(s.text);
    port.current?.postMessage({ t: 'settings', settings: s } satisfies ToFrame);
  };
  const postPlatform = () => port.current?.postMessage({ t: 'platform', platform: (document.documentElement.dataset.platform as Platform) ?? 'other' } satisfies ToFrame);
  const postPanelOpen = (open: boolean) => port.current?.postMessage({ t: 'panel-open', open } satisfies ToFrame);
  useEffect(() => {
    addEventListener('bgc:settings', postSettings);
    return () => removeEventListener('bgc:settings', postSettings);
  }, []);
  useEffect(() => {
    postPanelOpen(shellPanelOpen);
  }, [shellPanelOpen]);

  const onFrameLoad = (e: SyntheticEvent<HTMLIFrameElement>) => {
    port.current?.close();
    setShownSeq(null);
    setHudInfo(null);
    const ch = new MessageChannel();
    port.current = ch.port1;
    ch.port1.onmessage = (m: MessageEvent<ToShell>) => {
      const msg = m.data;
      const { frame: f, pending: p, busy: b } = latest.current;
      // Grow only: a frame that shrinks and regrows between turns moves the cards under a player's finger.
      if (msg?.t === 'size') {
        // A game laid out for the viewport is never taller than its frame; one that is gets the flow layout for good.
        // Both heights come from the same frame layout: a bar that grows a line mid-report must not flip a fitting game to flow.
        // A game on an older Kit sends no viewport: its frame's own height stands in.
        if (msg.height > (msg.viewport ?? frameEl.current?.clientHeight ?? Infinity) + 1) setFlow(true);
        return setContent((h) => Math.max(h, Math.min(msg.height, 10_000)));
      }
      if (msg?.t === 'ready') {
        // A ready with no v is a v1 game (Harbour Watch on 0.1.0). With no version in common the banner asks for an update.
        const speaks = agreeProtocol(HOST_PROTOCOL_VERSIONS, [msg.v ?? 1]) !== null;
        setOutdated(!speaks);
        return speaks && (postPlatform(), postSettings(), postPanelOpen(latest.current.shellPanelOpen), post());
      }
      if (msg?.t === 'shown') return setShownSeq(msg.seq);
      if (msg?.t === 'hud') return setHudInfo(msg.hud ?? null);
      if (msg?.t === 'tool-closed') {
        const btn = inlineToolRefs.current[msg.id];
        if (btn && btn.offsetParent !== null) btn.focus();
        else toolsTriggerRef.current?.focus();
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
          saveSettings({ ...settings(), graphics: g });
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
        if (!f?.canUndo || b || token === null) return;
        return send({ t: 'undo' });
      }
      if (msg?.t !== 'propose' || !f || token === null) return;
      setMessage('');
      // A legal move waits for the player's confirm; anything else goes to the server, whose refusal explains it.
      if (legalIndex(f, msg.move) >= 0) setPicked({ seq: f.seq, move: msg.move, lapsed: false });
      else send({ t: 'move', move: msg.move, clientMoveId: newId() });
    };
    // The sandboxed frame's origin is opaque, so '*' is the only target that reaches it; the port is private.
    e.currentTarget.contentWindow?.postMessage({ t: INIT, versions: [...HOST_PROTOCOL_VERSIONS] } satisfies Init, '*', [ch.port2]);
  };

  const drawerToggleRef = useRef<HTMLButtonElement>(null);
  const drawerCloseRef = useRef<HTMLButtonElement>(null);
  const drawerRef = useRef<HTMLElement>(null);
  const drawerWasOpen = useRef(false);
  const effectiveBots = leftBots ?? frame?.bots ?? [];
  const timedOutSeats = frame?.timedOutSeats ?? [];
  const canLeave = token !== null && !shared && !leftTable && !revoked && !!frame && !frame.outcome && frame.seat !== null && !effectiveBots.includes(frame.seat);
  const botNumber = (seat: string) => {
    const idx = effectiveBots.indexOf(seat);
    return idx >= 0 ? idx + 1 : Number(seat.slice(1)) || 1;
  };
  const name = (seat: string) => {
    if (seat === frame?.seat && !effectiveBots.includes(seat)) return 'You';
    const custom = hudInfo?.seatNames?.[seat];
    if (effectiveBots.includes(seat)) return custom ? `${custom} (Bot)` : `Bot ${botNumber(seat)}`;
    const fromFrame = frame?.seatNames?.[seat]?.trim();
    if (fromFrame) return fromFrame;
    const place = info?.seats.find((x) => x.seat === seat);
    return place ? (place.nickname ?? 'Open seat') : (custom ?? 'Open seat');
  };
  const shown = frame && shownSeq === frame.seq ? frame : null; // seq and turn show once the game frame has drawn this frame (T-5)
  const yourTurn = !!shown && !shown.outcome && !leftTable && shown.seat !== null && shown.activeSeats.includes(shown.seat);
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

  useEffect(() => {
    const shortId = tableId.slice(0, 6);
    const baseTitle = `${gameTitle ? `${gameTitle} — Table ${shortId}` : `Table ${shortId}`} · Board Game Commons`;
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
  }, [yourTurn, frame?.outcome, revoked, gameTitle, tableId]);

  useEffect(() => {
    if (!shown || revoked) return;
    if (prevYourTurnRef.current === false && yourTurn) {
      const s = settings();
      playTurnChime(s, 'turn');
      notifyTurn(tableId, shown.version.split('@')[0] ?? '', s);
    }
    prevYourTurnRef.current = yourTurn;
  }, [shown, yourTurn, revoked, tableId]);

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
          timedOut.seat === frame.seat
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
    if (!frame || !frame.activeSeats.length) return 'the table';
    const names = frame.activeSeats.map(name);
    if (names.every((n) => n === 'Open seat')) return names.length === 1 ? 'an open seat' : `${names.length} open seats`;
    return names.join(', ');
  };
  const revokedReason = revoked || info?.revoked || '';
  const spectating = token === null && !shared;
  const banner = replayMode ? `Replay · Move ${replayIndex} of ${replayTotal}`
    : leftTable ? 'You left this table · Bot took over'
    : revokedReason ? `Withdrawn: ${revokedReason}`
    : outdated ? 'This game needs an update to play on this table.'
    : loadError && !info ? 'Could not load table'
    : !frame ? 'Connecting…'
    : frame.outcome ? (hudInfo?.status ? hudInfo.status : `Game over · ${frame.outcome.winners.length ? `Winner: ${frame.outcome.winners.map(name).join(', ')}` : 'No winner'}`)
    : hudInfo?.status ? hudInfo.status
    : yourTurn ? (pending ? 'Your turn · confirm move' : 'Your turn')
    : `Waiting for ${waitingLabel()}`;

  // Fetch full public move log when the Table drawer is open (and refresh as new moves arrive).
  useEffect(() => {
    if (!drawerOpen || drawerTab !== 'table' || revokedReason) return;
    const currentSeq = frame?.seq ?? 0;
    if (lastFetchedLogSeqRef.current >= currentSeq && fullLog !== null) return;
    let cancelled = false;
    setLogLoading(true);
    setLogError('');
    api('GET', `/tables/${tableId}/log`).then((r: any) => {
      if (cancelled) return;
      setLogLoading(false);
      if (r.error) {
        setLogError(r.error);
        return;
      }
      if (Array.isArray(r.log)) {
        lastFetchedLogSeqRef.current = currentSeq;
        setFullLog(r.log as PublicLogEntry[]);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [drawerOpen, drawerTab, tableId, frame?.seq, revokedReason, fullLog]);

  // Reset pagination count when filter or sort changes.
  useEffect(() => {
    setLogVisibleCount(MOVE_LOG_PAGE_SIZE);
  }, [logQuery, logSeat, logOrder]);

  const exitReplay = useCallback(() => {
    setReplayPlaying(false);
    setReplaySeeking(false);
    setReplayMode(false);
    setReplayFrame(null);
    setReplayPayload(null);
    setReplayIndex(0);
    setReplayTotal(0);
    replayClientRef.current?.terminate();
    replayClientRef.current = null;
  }, []);

  const seekReplay = useCallback(async (targetIndex: number) => {
    const client = replayClientRef.current;
    if (!client) return;
    const clamped = Math.max(0, Math.min(replayTotal, Math.floor(targetIndex)));
    setReplayIndex(clamped);
    setReplaySeeking(true);
    const reqId = ++replaySeekReqRef.current;
    try {
      const res = await client.seek(clamped);
      if (reqId !== replaySeekReqRef.current || !replayModeRef.current) return;
      setReplayIndex(res.moveIndex);
      setReplayFrame(res.frame);
      setReplaySeeking(false);
    } catch (e) {
      if (reqId !== replaySeekReqRef.current) return;
      setReplaySeeking(false);
      setReplayPlaying(false);
      setReplayStatus(e instanceof Error ? e.message : 'Could not reconstruct that move.');
    }
  }, [replayTotal]);

  const startReplay = useCallback(async () => {
    if (!frame?.outcome || revokedReason || replayLoading || replayUnavailable) return;
    setReplayLoading(true);
    setReplayStatus('');
    try {
      const res = await api('GET', `/tables/${tableId}/replay`);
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

      const payload = res as ReplayPayload;
      replayClientRef.current?.terminate();
      const client = createReplayClient();
      replayClientRef.current = client;

      const rulesUrl = apiUrl(`/versions/${encodeURIComponent(payload.version)}/rules.js`);
      const seatNames = frame.seatNames;
      const initial = await client.init({
        rulesUrl,
        payload,
        seat: frame.seat,
        seatNames,
        initialMove: 0,
      });

      setReplayPayload(payload);
      setReplayTotal(initial.totalMoves);
      setReplayIndex(initial.moveIndex);
      setReplayFrame(initial.frame);
      setReplayPlaying(false);
      setReplayMode(true);
      setLogOrder('oldest');
      setReplayLoading(false);
    } catch (e) {
      replayClientRef.current?.terminate();
      replayClientRef.current = null;
      setReplayLoading(false);
      setReplayStatus(e instanceof Error ? e.message : 'Could not start replay for this match.');
    }
  }, [frame, revokedReason, replayLoading, replayUnavailable, tableId]);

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
    if (!replayMode || !replayPlaying || replayTotal <= 0) return;
    const intervalMs = Math.round(1000 / replaySpeed);
    const id = setInterval(() => {
      if (replayIndexRef.current >= replayTotal) {
        setReplayPlaying(false);
        return;
      }
      void seekReplay(replayIndexRef.current + 1);
    }, intervalMs);
    return () => clearInterval(id);
  }, [replayMode, replayPlaying, replaySpeed, replayTotal, seekReplay]);

  // Keyboard shortcuts for ReplayBar (Space, Left/Right arrows, Home/End, Escape).
  useEffect(() => {
    if (!replayMode) return;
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
  }, [replayMode, replayTotal, overlayDrawer, toolsOpen, settingsOpen, toggleReplayPlay, seekReplay, exitReplay]);

  // Map replay seq -> 1-based move index so clicking any log entry jumps straight to that move.
  const replaySeqToIndex = useMemo(() => {
    const map = new Map<number, number>();
    if (!replayPayload) return map;
    replayPayload.log.forEach((entry, idx) => map.set(entry.seq, idx + 1));
    return map;
  }, [replayPayload]);

  const activeReplaySeq = replayMode && replayIndex > 0 && replayPayload ? (replayPayload.log[replayIndex - 1]?.seq ?? null) : null;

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

  // Source entries for the Moves drawer: prefer full /log response, falling back to live frame.log.
  const logEntries: readonly PublicLogEntry[] = fullLog ?? frame?.log ?? [];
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
  const rematch = async () => {
    if (!frame || !info || rematchLock.current) return;
    rematchLock.current = true;
    setRematchBusy(true);
    setRematchError(null);
    setMessage('');
    try {
      let nextTableId = rematchTableId;
      if (!nextTableId) {
        const r = await api('POST', `/tables/${tableId}/rematch`, { token: rematchToken ?? token });
        if (r.error) {
          rematchLock.current = false;
          setRematchBusy(false);
          if (isCapError(r)) return setRematchError(r);
          return setMessage(r.error);
        }
        nextTableId = r.tableId as string;
      }
      if (shared) return location.assign(`/t/${nextTableId}?shared=1`);
      const j = await joinTable(nextTableId, nickname);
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
    const timer = setTimeout(() => setMessage(''), 6000);
    return () => clearTimeout(timer);
  }, [message, frame, online, revoked, setMessage]);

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
        drawerToggleRef.current?.focus();
      }
    }
  }, [drawerOpen, drawer, overlayDrawer]);
  const canRate = !!frame?.outcome && !revokedReason && token !== null;
  const canRematch = !!frame?.outcome && (token !== null || Boolean(shared));
  const canReplay = !!frame?.outcome && !revokedReason;
  const showTurnControls = token !== null || canRematch || canReplay;
  const visibleUnread = !chatMuted ? unreadCount : 0;
  const drawerLabel = drawerOpen
    ? 'Close table menu'
    : canRate
      ? 'Rate this game'
      : visibleUnread > 0
        ? `Table, ${visibleUnread} unread ${visibleUnread === 1 ? 'message' : 'messages'}`
        : openSeats
          ? `Table ${openSeats} open`
          : 'Table menu';
  const gameId = (frame?.version ?? info?.versionId ?? '').split('@')[0];
  const rulebook = rulebookFor(gameId);
  const livePhaseBadge = liveTurnPhaseBadge(frame);
  const jumpToRuleSection = (sectionId: RuleSectionId) => {
    setActiveRuleSection(sectionId);
    const target = drawerRef.current?.querySelector<HTMLElement>(`#rule-${sectionId}`);
    target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  const sharedBar = sharedAction?.(shown);
  const showBottomBar = replayMode || (!actionsUp && showTurnControls) || Boolean(sharedBar);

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
              onClick={rematch}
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
              onClick={startReplay}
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
  const gameTools = hudInfo?.tools ?? [];

  const bar = (
    <>
      <h1
        className={`banner${yourTurn ? ' mine' : ''}${confirmReady ? ' ready' : ''}${spectating ? ' spectating' : ''}`}
        data-testid="seated"
        data-spectating={spectating || undefined}
        data-header-actions={headerActions || undefined}
        data-large-text={textPct >= 200 || undefined}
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
            Watching{online && !revokedReason && <span className="live"> · Live</span>}
          </span>
        )}
        {hudInfo?.badge && !revokedReason && frame && !frame.outcome && (
          <span className="banner-badge">{hudInfo.badge}</span>
        )}
        <span className="banner-text">
          {banner}
          {!online && !revokedReason && !(loadError && !info) && <span className="sub"> Reconnecting…</span>}
        </span>
      </h1>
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
            const aria = tool.badge ? `${visible} ${tool.badge}` : tool.label;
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
      {spectating && openSeats > 0 && onTakeSeat && !revokedReason && !frame?.outcome && (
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
        onClick={() => setDrawer(!drawerOpen)}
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
        {!drawerOpen && !canRate && visibleUnread === 0 && openSeats > 0 && <> <span className="toggle-badge" aria-hidden="true">{openSeats}</span></>}
      </button>
    </>
  );

  return (
    <div className={`table${fits ? '' : ' flow'}`} data-testid="seat-view" data-seq={shown?.seq} data-your-turn={String(yourTurn)}>
      {slot && createPortal(bar, slot)}
      <div className="stagebox">
        {frame?.outcome && rematchTableId && !rematchDismissed && !revoked && (
          <div className="rematch-banner" data-testid="rematch-banner" role="region" aria-label="Rematch invitation" inert={overlayDrawer}>
            <div className="rematch-banner-copy">
              <svg className="rematch-banner-icon" viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M10 3a4.5 4.5 0 0 0-4.5 4.5v2.7L4 12.5h12l-1.5-2.3V7.5A4.5 4.5 0 0 0 10 3z" />
                <path d="M8.5 15.5a1.5 1.5 0 0 0 3 0" />
              </svg>
              <p>
                {rematchInitiator ? (
                  <><strong>{rematchInitiator}</strong> started a rematch</>
                ) : (
                  <>A rematch is ready</>
                )}
              </p>
            </div>
            <div className="rematch-banner-actions">
              <button type="button" className="quiet" data-testid="rematch-dismiss" onClick={() => setRematchDismissed(true)}>
                Dismiss
              </button>
              <button type="button" className="primary" data-testid="rematch-join" aria-busy={rematchBusy || undefined} disabled={rematchBusy} onClick={rematch}>
                Join rematch
              </button>
            </div>
          </div>
        )}
        {overlayDrawer && (
          <div className="side-scrim" data-testid="drawer-scrim" aria-hidden="true" onClick={() => setDrawer(false)} />
        )}
        <aside
          ref={drawerRef}
          tabIndex={-1}
          id="table-drawer"
          className="side"
          role={overlayDrawer ? 'dialog' : undefined}
          aria-modal={overlayDrawer || undefined}
          data-open={String(drawerOpen)}
          data-overlay={overlayDrawer ? 'true' : undefined}
          data-tab={drawerTab}
          aria-label="Table"
          hidden={!drawerOpen}
        >
          <div className="side-head">
            <div className="side-title">
              <h2>{drawerTab === 'rules' ? `${rulebook.title} Rules` : drawerTab === 'report' ? 'Report Bug' : 'Table'}</h2>
              {frame?.seats.length ? <p className="side-subtitle">{frame.seats.length} {frame.seats.length === 1 ? 'Player' : 'Players'}</p> : null}
            </div>
            <div className="drawer-tabs" role="tablist" aria-label="Table drawer sections">
              <button
                type="button"
                role="tab"
                id="tab-table"
                data-testid="tab-table"
                className={`quiet drawer-tab${drawerTab === 'table' ? ' active' : ''}`}
                aria-selected={drawerTab === 'table'}
                aria-controls="panel-table"
                onClick={() => setDrawerTab('table')}
              >
                <svg className="btn-icon" viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <circle cx="7.5" cy="7" r="2.5" />
                  <path d="M3 15.5C3.5 13 5.2 11.8 7.5 11.8C9.8 11.8 11.5 13 12 15.5" />
                  <circle cx="13.5" cy="7.5" r="2" />
                  <path d="M13.5 11.8C15.2 11.9 16.5 13 17 15" />
                </svg>
                <span>Table</span>
              </button>
              <button
                type="button"
                role="tab"
                id="tab-chat"
                data-testid="tab-chat"
                className={`quiet drawer-tab${drawerTab === 'chat' ? ' active' : ''}`}
                aria-selected={drawerTab === 'chat'}
                aria-controls="panel-chat"
                onClick={() => setDrawerTab('chat')}
              >
                <svg className="btn-icon" viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M3.5 5.5A2 2 0 0 1 5.5 3.5H14.5A2 2 0 0 1 16.5 5.5V12A2 2 0 0 1 14.5 14H8L4.2 16.8C3.8 17.1 3.5 16.9 3.5 16.4V5.5Z" />
                </svg>
                <span>Chat</span>
                {drawerTab !== 'chat' && visibleUnread > 0 && (
                  <span className="tab-unread-badge" data-testid="tab-unread-badge" aria-hidden="true">{visibleUnread > 99 ? '99+' : visibleUnread}</span>
                )}
              </button>
              <button
                type="button"
                role="tab"
                id="tab-rules"
                aria-selected={drawerTab === 'rules'}
                data-testid="drawer-tab-rules"
                className={`quiet drawer-tab${drawerTab === 'rules' ? ' active' : ''}`}
                onClick={() => setDrawerTab('rules')}
              >
                <span>Rules</span>
              </button>
              <button
                type="button"
                role="tab"
                id="tab-report"
                aria-selected={drawerTab === 'report'}
                data-testid="drawer-tab-report"
                className={`quiet drawer-tab${drawerTab === 'report' ? ' active' : ''}`}
                onClick={() => setDrawerTab('report')}
              >
                <span>Report Bug</span>
              </button>
            </div>
            <button ref={drawerCloseRef} type="button" className="secondary side-close" onClick={() => setDrawer(false)}>Close</button>
          </div>
          {drawerTab === 'table' ? (
            <div id="panel-table" role="tabpanel" aria-labelledby="tab-table" className="drawer-panel drawer-panel-table">
              {frame?.outcome && !revokedReason && token !== null && <Feedback tableId={tableId} token={token} />}
              <section className="seats" aria-label="Seats">
                <h2>Seats</h2>
                <ul>
                  {(frame?.seats ?? []).map((seat, i) => {
                    const bot = effectiveBots.includes(seat);
                    const custom = hudInfo?.seatNames?.[seat];
                    const infoSeat = info?.seats.find((s) => s.seat === seat);
                    const occupied = Boolean(infoSeat?.nickname);
                    const isTimedOut = !bot && !frame!.outcome && timedOutSeats.includes(seat);
                    const canExpelSeat = isTimedOut && canLeave && seat !== frame!.seat;
                    const seatLabel = bot
                      ? (custom ? `${custom} (Bot)` : `Bot ${botNumber(seat)}`)
                      : seat === frame!.seat
                        ? `${nickname} (you)`
                        : name(seat);
                    const isSelf = !bot && seat === frame!.seat && token !== null && !shared;
                    const canReissue = !bot && frame!.seat === 's0' && seat !== frame!.seat && occupied && token !== null && !shared;
                    return (
                      <li
                        key={seat}
                        className={`seat-card${isTimedOut ? ' seat-timed-out' : ''}`}
                        data-testid="seat"
                        data-seat={seat}
                        data-bot={String(bot)}
                        data-timed-out={String(isTimedOut)}
                        style={{ '--seat': `var(--bgc-seat-${i % SEAT_SHAPES.length})` } as CSSProperties}
                      >
                        <div className="seat-head">
                          <span className="shape" aria-hidden="true">{SEAT_SHAPES[i % SEAT_SHAPES.length]}</span>
                          <span className="who">{seatLabel}</span>
                          {isTimedOut ? (
                            <span className="tag tag-afk" data-testid={`afk-${seat}`}>Timed out</span>
                          ) : frame!.activeSeats.includes(seat) && !frame!.outcome ? (
                            <span className="tag">to move</span>
                          ) : null}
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
                        {canExpelSeat && (
                          <div className="seat-expel">
                            <p className="seat-note">Missed turn clock. Any player can hand this seat to a bot.</p>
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
                  <p className="leave-note">You left this table. A bot has taken over your seat and this table was removed from your queue.</p>
                  <a className="btn secondary" href="/queue">Back to your queue</a>
                </section>
              ) : canLeave ? (
                <section className="leave-card" aria-label="Leave table">
                  {leaveConfirm ? (
                    <>
                      <p className="leave-confirm-title">Leave this table? A bot will take over your seat.</p>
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
                      <p className="leave-note">A bot will finish your seat and remove this table from your queue.</p>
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
                {logError && <p className="msg" role="alert">{logError}</p>}
                {moveLogPage.totalEntries === 0 ? (
                  <p className="log-empty">{logLoading ? 'Loading moves…' : 'No moves yet.'}</p>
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
                        const targetMoveIndex = replaySeqToIndex.get(item.entry.seq) ?? item.moveIndex;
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
                                  void seekReplay(targetMoveIndex);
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
              <Invite tableId={tableId} info={info} />
              <button type="button" className="quiet drawer-report-link" onClick={() => setDrawerTab('report')}>
                Report a rules or match bug
              </button>
              <a className="btn quiet side-queue" href="/queue" title="Leave this table and open your queue">Your turn queue</a>
            </div>
          ) : drawerTab === 'chat' ? (
            <div id="panel-chat" role="tabpanel" aria-labelledby="tab-chat" className="drawer-panel drawer-panel-chat">
              <div className="chat-bar">
                <span className="chat-bar-title">Table Chat</span>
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
              <div ref={chatFeedRef} id="chat-feed" className="chat-feed" data-testid="chat-feed" role="log" aria-live="polite" aria-label="Table chat messages">
                {token === null ? (
                  <p className="chat-empty">Join a seat to use table chat and quick reactions.</p>
                ) : chatMessages.length === 0 ? (
                  <p className="chat-empty">No messages yet. Say hello to the table.</p>
                ) : (
                  chatMessages.map((m) => {
                    const seatIndex = Math.max(0, frame?.seats.indexOf(m.seat) ?? 0);
                    const mine = m.seat === frame?.seat;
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
                            <span className="chat-msg-name">{name(m.seat)}</span>
                          </span>
                          <time className="chat-msg-time" dateTime={new Date(m.ts).toISOString()}>{formatChatTime(m.ts)}</time>
                        </div>
                        <p className="chat-msg-text">{m.text}</p>
                      </article>
                    );
                  })
                )}
              </div>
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
                <form id="chat-form" className="chat-form" data-testid="chat-form" onSubmit={submitChat}>
                  <input
                    id="chat-input"
                    data-testid="chat-input"
                    type="text"
                    maxLength={CHAT_MAX_LENGTH}
                    value={chatDraft}
                    onChange={(e) => setChatDraft(e.target.value)}
                    placeholder="Write to the table…"
                    aria-label="Table chat message"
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
                </form>
              </div>
            </div>
          ) : drawerTab === 'rules' ? (
            <div className="rules-panel" data-testid="rules-panel">
              <nav className="rule-pills" aria-label="Rulebook sections">
                {rulebook.sections.map((sec) => (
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
                {rulebook.sections.map((sec) => {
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
              <button type="button" className="quiet drawer-report-link" onClick={() => setDrawerTab('report')}>
                Report a rules or match bug
              </button>
            </div>
          ) : (
            <BugReport tableId={tableId} token={token} seq={frame?.seq ?? 0} revoked={Boolean(revoked)} />
          )}
        </aside>
        {info ? (
          <iframe ref={frameEl} className="game" data-testid="game-frame" title="Game board" sandbox="allow-scripts" src={info.frameUrl} onLoad={onFrameLoad}
            inert={overlayDrawer}
            style={fits ? undefined : { height: content }} />
        ) : loadError ? (
          <div className="load-error-wrap" inert={overlayDrawer}>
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
        <div className="live" aria-live="assertive">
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
          {storageRestricted && token !== null && !shared && (
            <div className="storage-warn" data-testid="storage-warning" role="alert">
              <p>Browser storage is restricted in this window. Copy your seat link before closing this tab so you keep your seat.</p>
              <button type="button" className="primary" onClick={mintOwnSeatLink} disabled={recoveryBusy === 'self'}>
                {recoveryBusy === 'self' ? 'Creating link…' : recovery && recovery.seat === frame?.seat && recovery.copied ? `Copied (${recovery.code})` : 'Copy seat link'}
              </button>
            </div>
          )}
        </div>
        {reactionToast && !chatMuted && (
          <div className="reaction-toast-wrap" id="reaction-toast" data-testid="reaction-toast" role="status" aria-live="polite">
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
      {showBottomBar && (
        replayMode ? (
          <ReplayBar
            moveIndex={replayIndex}
            totalMoves={replayTotal}
            playing={replayPlaying}
            seeking={replaySeeking}
            speed={replaySpeed}
            inert={overlayDrawer}
            onFirst={() => { setReplayPlaying(false); void seekReplay(0); }}
            onPrev={() => { setReplayPlaying(false); void seekReplay(replayIndex - 1); }}
            onTogglePlay={toggleReplayPlay}
            onNext={() => { setReplayPlaying(false); void seekReplay(replayIndex + 1); }}
            onLast={() => { setReplayPlaying(false); void seekReplay(replayTotal); }}
            onSeek={(idx) => { setReplayPlaying(false); void seekReplay(idx); }}
            onSpeedChange={setReplaySpeed}
            onExit={exitReplay}
          />
        ) : (
          <div className="actionbar" role="toolbar" aria-label="Turn actions" inert={overlayDrawer}>
            {sharedBar}
            {!actionsUp && turnButtons}
          </div>
        )
      )}
    </div>
  );
}

function getFocusable(container: HTMLElement): HTMLElement[] {
  return Array.from(
    container.querySelectorAll<HTMLElement>(
      'a[href], summary, button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])',
    ),
  ).filter((el) => {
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
function Feedback({ tableId, token }: { tableId: string; token: string }) {
  const [rating, setRating] = useState('5');
  const [comment, setComment] = useState('');
  const [state, setState] = useState<'open' | 'busy' | 'sent'>('open');
  const [error, setError] = useState('');
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setState('busy');
    const r = await api('POST', `/tables/${tableId}/feedback`, { token, rating: Number(rating), comment });
    setError(r.error ?? '');
    setState(r.error ? 'open' : 'sent');
  };
  if (state === 'sent') return <p className="card feedback" data-testid="feedback-sent" role="status">Thanks: the creator will see your rating.</p>;
  return (
    <form className="card form feedback" data-testid="feedback-form" onSubmit={submit}>
      <h2>Rate this game</h2>
      <label htmlFor="feedback-rating">Rating</label>
      <select id="feedback-rating" data-testid="feedback-rating" value={rating} onChange={(e) => setRating(e.target.value)}>
        {['5 – loved it', '4', '3', '2', '1 – did not enjoy it'].map((t) => <option key={t} value={t[0]}>{t}</option>)}
      </select>
      <label htmlFor="feedback-comment">Comment for the creator (optional)</label>
      <textarea id="feedback-comment" data-testid="feedback-comment" maxLength={1000} rows={3} value={comment} onChange={(e) => setComment(e.target.value)} />
      <button className="primary" data-testid="feedback-submit" disabled={state === 'busy'}>Send rating</button>
      {error && <p className="msg" role="alert">{error}</p>}
    </form>
  );
}

export function Invite({ tableId, info }: { tableId: string; info?: { seats: TableSeatInfo[] } | null }) {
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

  const [fetchedSeats, setFetchedSeats] = useState<TableSeatInfo[] | null>(null);
  const [loadError, setLoadError] = useState('');

  useEffect(() => {
    if (info !== undefined) return;
    let stopped = false;
    setFetchedSeats(null);
    setLoadError('');
    api('GET', `/tables/${tableId}`).then((r: any) => {
      if (stopped) return;
      if (r && Array.isArray(r.seats)) setFetchedSeats(r.seats);
      else setLoadError(r?.error ?? 'Could not check open seats.');
    });
    return () => {
      stopped = true;
    };
  }, [tableId, info]);

  const seats = info !== undefined ? (info?.seats ?? null) : fetchedSeats;
  const availability = inviteAvailability(seats);

  return (
    <section className="card invite" data-testid="invite">
      <h2>Invite players</h2>
      {loadError ? (
        <p className="invite-status" data-testid="invite-status">{loadError}</p>
      ) : (
        <>
          <p className="invite-status" data-testid="invite-status">{availability.message}</p>
          {availability.canInvite && (
            <>
              <img data-testid="invite-qr" src={apiUrl(`/qr?data=${encodeURIComponent(url)}`)} width={168} height={168} alt="QR code of the invite link" />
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
              <button type="button" data-testid="invite-copy" onClick={copyLink}>
                {copied ? 'Copied' : 'Copy link'}
              </button>
            </>
          )}
        </>
      )}
    </section>
  );
}
