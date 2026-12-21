// A seated table: one WebSocket per seat, the game frame in a sandboxed iframe, and the platform's
// TurnPhaseBanner, seats, ActionBar (confirm, UndoConfirmGuard, rematch), ActionLog and invite (PRD §9).
// The table fills the viewport and never scrolls (ADR 0005 (b)5); seats, moves and invite live in a drawer.
import { useCallback, useEffect, useRef, useState, type CSSProperties, type FormEvent, type ReactNode, type SyntheticEvent } from 'react';
import { createPortal } from 'react-dom';
import { HOST_PROTOCOL_VERSIONS, INIT, SEAT_SHAPES, agreeProtocol, legalIndex, type Init, type ClientMessage, type Frame, type GameEvent, type HudInfo, type HudTool, type Json, type Platform, type ServerMessage, type ToFrame, type ToShell } from '@boardgamecommons/core';
import { api, apiUrl, saveSettings, settings, startTable, wsUrl } from './store.ts';
import { rulebookFor, type RuleSectionId } from './rules.ts';

const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

/** The seat's live frame. A move stays unacknowledged until the log shows it or the server refuses it,
 * and is resent with the same clientMoveId on every reconnect; the room applies an id once (T-5). */
function useSeat(tableId: string, token: string | null) {
  const [frame, setFrame] = useState<Frame | null>(null);
  const [message, setMessage] = useState('');
  const [revoked, setRevoked] = useState('');
  const [online, setOnline] = useState(true);
  const [busy, setBusy] = useState(false);
  const s = useRef({ ws: null as WebSocket | null, unacked: null as null | { msg: ClientMessage & { t: 'move' }; seq: number }, frame: null as Frame | null });

  useEffect(() => {
    let stopped = false;
    if (token === null) {
      let timer: ReturnType<typeof setTimeout>;
      const refresh = async () => {
        const result = await api('GET', `/tables/${tableId}/public-frame`);
        if (stopped) return;
        const ok = Number.isInteger(result.seq);
        setOnline(ok);
        setMessage(ok ? '' : result.error);
        if (ok) setFrame(old => old?.seq === result.seq ? old : result);
        timer = setTimeout(refresh, 1000);
      };
      void refresh();
      return () => {
        stopped = true;
        clearTimeout(timer);
      };
    }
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
          const u = st.unacked;
          if (u && m.frame.log.some((x) => x.seq > u.seq && x.seat === m.frame.seat)) ack();
          st.frame = m.frame;
          setFrame(m.frame);
        } else if (m.t === 'error') {
          if (st.unacked && st.unacked.msg.clientMoveId === m.clientMoveId) ack();
          setMessage(m.error);
        } else if (m.t === 'revoked') {
          stopped = true;
          setRevoked(m.reason);
        }
      };
      ws.onclose = () => {
        if (stopped) return;
        setOnline(false);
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
    const st = s.current;
    setMessage('');
    if (msg.t === 'move') {
      st.unacked = { msg, seq: st.frame?.seq ?? 0 };
      setBusy(true);
    }
    if (st.ws?.readyState === WebSocket.OPEN) st.ws.send(JSON.stringify(msg));
  }, []);
  return { frame, message, setMessage, revoked, online, busy, send };
}

type Info = { versionId: string; linkToken: string; frameUrl: string; turnSeconds: number | null; seats: { seat: string; bot: boolean; nickname: string | null }[] };

const EXTENDED_SHAPES = [...SEAT_SHAPES, '★', '✦', '✚', '⬟', '⬢', '▼'] as const;

/** Plain text for a structured event: "hearts.play-card" {card: "QS"} reads "play card QS". The mover is shown already. */
const describe = (e: GameEvent, mover: string, name: (seat: string) => string) =>
  (typeof e.summary === 'string' && e.summary) || [
    e.type.split('.').at(-1)!.replace(/[-_]/g, ' '),
    ...Object.entries(e).flatMap(([k, v]) =>
      k === 'type' || k === 'summary' || k === 'visibleTo' || k === 'round' || v === null || typeof v === 'object' || typeof v === 'boolean' || (k === 'seat' && v === mover)
        ? []
        : k === 'seat' || k === 'target'
          ? [name(String(v))]
          : [String(v).replace(/[-_]/g, ' ')],
    ),
  ].join(' ');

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

export function Table({ tableId, token, nickname, sharedAction, shared, onGameName }: {
  tableId: string; token: string | null; nickname: string; sharedAction?: (frame: Frame | null) => ReactNode; shared?: boolean; onGameName?: (name: string) => void;
}) {
  const { frame, message, setMessage, revoked, online, busy, send } = useSeat(tableId, token);
  const [info, setInfo] = useState<Info | null>(null);
  useEffect(() => {
    const raw = (info?.versionId ?? frame?.version)?.split('@')[0]?.trim();
    if (!raw || !onGameName) return;
    onGameName(raw.split(/[-_]+/).filter(Boolean).map((p) => p[0].toUpperCase() + p.slice(1)).join(' '));
  }, [info?.versionId, frame?.version, onGameName]);
  const [picked, setPicked] = useState<{ seq: number; move: Json } | null>(null);
  const [shownSeq, setShownSeq] = useState<number | null>(null); // the seq the game frame last drew
  const [outdated, setOutdated] = useState(false); // the game speaks no Host protocol version this shell does
  const [drawer, setDrawer] = useState<boolean | null>(null); // null: open while seats are empty or the game is over
  const [drawerTab, setDrawerTab] = useState<'table' | 'rules' | 'report'>('table');
  const [activeRuleSection, setActiveRuleSection] = useState<RuleSectionId>('overview');
  const [content, setContent] = useState(0); // the game document's height, as the frame reports it
  const [hudInfo, setHudInfo] = useState<HudInfo | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [textPct, setTextPct] = useState(() => settings().text);
  const toolsTriggerRef = useRef<HTMLButtonElement>(null);
  const toolsMenuRef = useRef<HTMLDivElement>(null);
  const inlineToolRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const port = useRef<MessagePort | null>(null);
  useEffect(() => {
    (window as any).__bgcToken = token;
    return () => { delete (window as any).__bgcToken; };
  }, [token]);
  useEffect(() => () => port.current?.close(), []);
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
      if (r.error) setMessage(r.error);
      else {
        setInfo(r);
        const open = (r.seats ?? []).filter((x: { bot: boolean; nickname: string | null }) => !x.bot && x.nickname === null).length;
        if (open > 0) timer = setTimeout(fetchInfo, 2000);
      }
    };
    void fetchInfo();
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
  }, [tableId, frame?.seq, setMessage]);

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

  const pending = picked && frame && picked.seq === frame.seq ? picked.move : null;
  const openSeats = info?.seats.filter((x) => !x.bot && x.nickname === null).length ?? 0;
  // At the end the game shows its own result: open the drawer only where it leaves the table in view.
  const drawerOpen = drawer ?? (!shared && (openSeats > 0 || (!!frame?.outcome && roomy)));
  const overlayDrawer = drawerOpen && !wideDrawer;
  const shellPanelOpen = drawerOpen || settingsOpen || toolsOpen;
  const latest = useRef({ frame, pending, busy, shellPanelOpen });
  latest.current = { frame, pending, busy, shellPanelOpen };
  const post = () => latest.current.frame && port.current?.postMessage({ t: 'frame', frame: latest.current.frame, pending: latest.current.pending });
  useEffect(() => void post(), [frame, pending]);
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
      if (msg?.t === 'cancel') return setPicked(null);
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
      if (legalIndex(f, msg.move) >= 0) setPicked({ seq: f.seq, move: msg.move });
      else send({ t: 'move', move: msg.move, clientMoveId: newId() });
    };
    // The sandboxed frame's origin is opaque, so '*' is the only target that reaches it; the port is private.
    e.currentTarget.contentWindow?.postMessage({ t: INIT, versions: [...HOST_PROTOCOL_VERSIONS] } satisfies Init, '*', [ch.port2]);
  };

  const drawerToggleRef = useRef<HTMLButtonElement>(null);
  const drawerCloseRef = useRef<HTMLButtonElement>(null);
  const drawerRef = useRef<HTMLElement>(null);
  const drawerWasOpen = useRef(false);
  const botNumber = (seat: string) => {
    const idx = frame?.bots.indexOf(seat) ?? -1;
    return idx >= 0 ? idx + 1 : Number(seat.slice(1)) || 1;
  };
  const name = (seat: string) => {
    if (seat === frame?.seat) return 'You';
    const custom = hudInfo?.seatNames?.[seat];
    if (frame?.bots.includes(seat)) return custom ? `${custom} (Bot)` : `Bot ${botNumber(seat)}`;
    const place = info?.seats.find((x) => x.seat === seat);
    return place ? (place.nickname ?? 'Open seat') : (custom ?? 'Open seat');
  };
  const shown = frame && shownSeq === frame.seq ? frame : null; // seq and turn show once the game frame has drawn this frame (T-5)
  const yourTurn = !!shown && !shown.outcome && shown.seat !== null && shown.activeSeats.includes(shown.seat);
  const waitingLabel = () => {
    if (!frame || !frame.activeSeats.length) return 'the table';
    const names = frame.activeSeats.map(name);
    if (names.every((n) => n === 'Open seat')) return names.length === 1 ? 'an open seat' : `${names.length} open seats`;
    return names.join(', ');
  };
  const banner = revoked ? `Withdrawn: ${revoked}`
    : outdated ? 'This game needs an update to play on this table.'
    : !frame ? 'Connecting…'
    : frame.outcome ? (hudInfo?.status ? hudInfo.status : `Game over · ${frame.outcome.winners.length ? `Winner: ${frame.outcome.winners.map(name).join(', ')}` : 'No winner'}`)
    : hudInfo?.status ? hudInfo.status
    : yourTurn ? (pending ? 'Your turn · confirm move' : 'Your turn')
    : `Waiting for ${waitingLabel()}`;

  const confirm = useCallback(() => {
    if (pending === null) return;
    setPicked(null);
    send({ t: 'move', move: pending, clientMoveId: newId() });
  }, [pending, send]);
  const rematch = async () => {
    if (!frame || !info) return;
    const bots = frame.bots.map(b => frame.seats.indexOf(b));
    const r = shared
      ? await api('POST', '/tables', { linkToken: info.linkToken, seats: frame.seats.length, bots, turnSeconds: info.turnSeconds ?? undefined })
      : await startTable(info.linkToken, frame.seats.length, bots, nickname, info.turnSeconds ?? undefined);
    if (r.tableId) location.assign(`/t/${r.tableId}${shared ? '?shared=1' : ''}`);
    else setMessage(r.error);
  };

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
  const canRate = !!frame?.outcome && !revoked && token !== null;
  const drawerLabel = drawerOpen ? 'Close table menu' : canRate ? 'Rate this game' : openSeats ? `Table ${openSeats} open` : 'Table menu';
  const gameId = (frame?.version ?? info?.versionId ?? '').split('@')[0];
  const rulebook = rulebookFor(gameId);
  const jumpToRuleSection = (sectionId: RuleSectionId) => {
    setActiveRuleSection(sectionId);
    const target = drawerRef.current?.querySelector<HTMLElement>(`#rule-${sectionId}`);
    target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  const sharedBar = sharedAction?.(shown);
  const showBottomBar = (!actionsUp && (token !== null || !!frame?.outcome)) || Boolean(sharedBar);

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
  const turnButtons = (token !== null || frame?.outcome) && (
    <>
      {frame?.outcome ? (
        <button type="button" className="primary" data-testid="rematch" onClick={rematch}>Rematch</button>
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
        className={`banner${yourTurn ? ' mine' : ''}${confirmReady ? ' ready' : ''}`}
        data-testid="seated"
        data-header-actions={headerActions || undefined}
        data-large-text={textPct >= 200 || undefined}
        aria-live="polite"
      >
        <span className="banner-dot" aria-hidden="true" />
        {hudInfo?.badge && !revoked && frame && !frame.outcome && (
          <span className="banner-badge">{hudInfo.badge}</span>
        )}
        <span className="banner-text">
          {banner}
          {!online && !revoked && <span className="sub"> Reconnecting…</span>}
        </span>
      </h1>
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
        {!drawerOpen && !canRate && openSeats > 0 && <> <span className="toggle-badge" aria-hidden="true">{openSeats}</span></>}
      </button>
    </>
  );

  return (
    <div className={`table${fits ? '' : ' flow'}`} data-testid="seat-view" data-seq={shown?.seq} data-your-turn={String(yourTurn)}>
      {slot && createPortal(bar, slot)}
      <div className="stagebox">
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
          aria-label="Table"
          hidden={!drawerOpen}
        >
          <div className="side-head">
            <h2>{drawerTab === 'rules' ? `${rulebook.title} Rules` : drawerTab === 'report' ? 'Report Bug' : 'Table'}</h2>
            <a className="btn quiet side-queue" href="/queue" title="Leave this table and open your queue">Your turn queue</a>
            <button ref={drawerCloseRef} type="button" className="secondary side-close" onClick={() => setDrawer(false)}>Close</button>
          </div>
          <div className="drawer-tabs" role="tablist" aria-label="Table drawer sections">
            <button
              type="button"
              role="tab"
              aria-selected={drawerTab === 'table'}
              data-testid="drawer-tab-table"
              className={drawerTab === 'table' ? 'drawer-tab active' : 'drawer-tab'}
              onClick={() => setDrawerTab('table')}
            >
              Table
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={drawerTab === 'rules'}
              data-testid="drawer-tab-rules"
              className={drawerTab === 'rules' ? 'drawer-tab active' : 'drawer-tab'}
              onClick={() => setDrawerTab('rules')}
            >
              Rules
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={drawerTab === 'report'}
              data-testid="drawer-tab-report"
              className={drawerTab === 'report' ? 'drawer-tab active' : 'drawer-tab'}
              onClick={() => setDrawerTab('report')}
            >
              Report Bug
            </button>
          </div>

          {drawerTab === 'table' && (
            <>
              {frame?.outcome && !revoked && token !== null && <Feedback tableId={tableId} token={token} />}
              <section className="seats" aria-label="Seats">
                <h2>Seats</h2>
                <ul>
                  {(frame?.seats ?? []).map((seat, i) => {
                    const bot = frame!.bots.includes(seat);
                    const custom = hudInfo?.seatNames?.[seat];
                    const seatLabel = bot
                      ? (custom ? `${custom} (Bot)` : `Bot ${botNumber(seat)}`)
                      : seat === frame!.seat
                        ? `${nickname} (you)`
                        : name(seat);
                    return (
                      <li key={seat} data-testid="seat" data-bot={String(bot)} style={{ '--seat': `var(--bgc-seat-${i % 4})` } as CSSProperties}>
                        <span className="shape" aria-hidden="true">{EXTENDED_SHAPES[i % EXTENDED_SHAPES.length]}</span>
                        <span className="who">{seatLabel}</span>
                        {frame!.activeSeats.includes(seat) && !frame!.outcome && <span className="tag">to move</span>}
                      </li>
                    );
                  })}
                </ul>
              </section>
              <section className="log" aria-label="Moves so far">
                <h2>Moves</h2>
                {(frame?.log?.length ?? 0) === 0 ? (
                  <p className="log-empty">No moves yet.</p>
                ) : (
                  <ol tabIndex={0} aria-label="Move log, newest first">
                    {[...(frame?.log ?? [])].reverse().slice(0, 50).map((e) => (
                      <li key={e.seq}>
                        <b>{name(e.seat)}</b> {e.events.map((ev) => describe(ev, e.seat, name)).join('; ') || 'acted'}
                      </li>
                    ))}
                  </ol>
                )}
              </section>
              <Invite tableId={tableId} />
              <button type="button" className="quiet drawer-report-link" onClick={() => setDrawerTab('report')}>
                Report a rules or match bug
              </button>
            </>
          )}

          {drawerTab === 'rules' && (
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
                {rulebook.sections.map((sec) => (
                  <article key={sec.id} id={`rule-${sec.id}`} className="card rule-card">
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
              <button type="button" className="quiet drawer-report-link" onClick={() => setDrawerTab('report')}>
                Report a rules or match bug
              </button>
            </div>
          )}

          {drawerTab === 'report' && (
            <BugReport tableId={tableId} token={token} seq={frame?.seq ?? 0} revoked={Boolean(revoked)} />
          )}
        </aside>
        {info && (
          <iframe ref={frameEl} className="game" data-testid="game-frame" title="Game board" sandbox="allow-scripts" src={info.frameUrl} onLoad={onFrameLoad}
            inert={overlayDrawer}
            style={fits ? undefined : { height: content }} />
        )}
        <div className="live" aria-live="assertive">{message && <p className="msg" data-testid="message" role="alert">{message}</p>}</div>
      </div>
      {showBottomBar && (
        <div className="actionbar" role="toolbar" aria-label="Turn actions" inert={overlayDrawer}>
          {sharedBar}
          {!actionsUp && turnButtons}
        </div>
      )}
    </div>
  );
}

function getFocusable(container: HTMLElement): HTMLElement[] {
  return Array.from(
    container.querySelectorAll<HTMLElement>(
      'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])',
    ),
  ).filter((el) => {
    if (el.hasAttribute('hidden') || el.closest('[hidden], [inert]')) return false;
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

export function Invite({ tableId }: { tableId: string }) {
  const url = `${location.origin}/t/${tableId}`;
  const [copied, setCopied] = useState(false);
  return (
    <section className="card invite">
      <h2>Invite players</h2>
      <img data-testid="invite-qr" src={apiUrl(`/qr?data=${encodeURIComponent(url)}`)} width={168} height={168} alt="QR code of the invite link" />
      <p className="url">{url}</p>
      <button onClick={() => navigator.clipboard?.writeText(url).then(() => setCopied(true))}>{copied ? 'Copied' : 'Copy link'}</button>
    </section>
  );
}
