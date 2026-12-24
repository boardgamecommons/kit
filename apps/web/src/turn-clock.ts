// Turn clock helpers: presets, server clock skew adjustment, formatting, low-time thresholds,
// short Web Audio chimes (paired with visual cues per BGA Studio Guidelines D.4), and opt-in notifications.
import type { Settings } from '@boardgamecommons/core';
import { shortId } from './local/room.ts';

export type TurnTimerPreset = { value: string; label: string; seconds?: number };

export const TURN_TIMER_PRESETS: readonly TurnTimerPreset[] = [
  { value: '', label: 'No timer' },
  { value: '30', label: '30 seconds', seconds: 30 },
  { value: '60', label: '1 minute', seconds: 60 },
  { value: '120', label: '2 minutes', seconds: 120 },
  { value: '300', label: '5 minutes', seconds: 300 },
  { value: '86400', label: '24 hours', seconds: 86_400 },
  { value: '259200', label: '3 days', seconds: 259_200 },
];

export const LOW_TIME_FLOOR_MS = 15_000;

/** Computes server-minus-client clock offset in ms from a frame's serverNowMs. */
export function computeSkewMs(serverNowMs: number | undefined, clientNowMs = Date.now()): number {
  return typeof serverNowMs === 'number' && Number.isFinite(serverNowMs) ? serverNowMs - clientNowMs : 0;
}

/** Remaining ms until turnDeadlineMs, adjusted for client clock skew. */
export function remainingTurnMs(turnDeadlineMs: number, clientNowMs = Date.now(), skewMs = 0): number {
  return Math.max(0, turnDeadlineMs - (clientNowMs + skewMs));
}

/** Formats a configured turn timer duration concisely for lobby badges (e.g. 30s, 1m, 24h, 3d). */
export function formatTurnDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '';
  if (seconds < 60) return `${Math.round(seconds)}s`;
  if (seconds % 86_400 === 0) return `${seconds / 86_400}d`;
  if (seconds % 3600 === 0) return `${seconds / 3600}h`;
  if (seconds % 60 === 0) return `${seconds / 60}m`;
  return `${Math.round(seconds / 60)}m`;
}

/** Formats remaining time: M:SS for real-time (< 1 hour) or Hh MMm for multi-hour games. */
export function formatCountdown(remainingMs: number): string {
  const totalSeconds = Math.max(0, Math.ceil(remainingMs / 1000));
  if (totalSeconds >= 3600) {
    const hours = Math.floor(totalSeconds / 3600);
    const mins = Math.floor((totalSeconds % 3600) / 60);
    return `${hours}h ${String(mins).padStart(2, '0')}m`;
  }
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

/** True when remaining time drops below 25% of turnSeconds or 15 seconds. */
export function isLowTime(remainingMs: number, turnSeconds?: number | null): boolean {
  if (remainingMs <= LOW_TIME_FLOOR_MS) return true;
  if (typeof turnSeconds === 'number' && turnSeconds > 0 && remainingMs <= turnSeconds * 1000 * 0.25) return true;
  return false;
}

let audioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!audioCtx) audioCtx = new Ctor();
  return audioCtx;
}

/** Plays a short, purposeful Web Audio chime respecting muted, turnSound, and volume settings. */
export function playTurnChime(s: Settings, kind: 'turn' | 'low' = 'turn'): boolean {
  if (s.muted || s.turnSound === false) return false;
  const rawVol = typeof s.volume === 'number' && Number.isFinite(s.volume) ? Math.max(0, Math.min(1, s.volume)) : 0.7;
  if (rawVol <= 0) return false;
  try {
    const ctx = getAudioContext();
    if (!ctx) return false;
    if (ctx.state === 'suspended') void ctx.resume().catch(() => {});
    const now = ctx.currentTime;
    const peak = (kind === 'turn' ? 0.14 : 0.1) * rawVol;

    const playTone = (freq: number, startOffset: number, duration: number, type: OscillatorType) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now + startOffset);
      gain.gain.setValueAtTime(0.0001, now + startOffset);
      gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), now + startOffset + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + startOffset + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + startOffset);
      osc.stop(now + startOffset + duration + 0.02);
    };

    if (kind === 'turn') {
      // Short ascending two-note chime (~200 ms total).
      playTone(587.33, 0, 0.11, 'sine'); // D5
      playTone(880, 0.08, 0.14, 'sine'); // A5
    } else {
      // Subtle low-time warning cue (~140 ms).
      playTone(440, 0, 0.12, 'triangle'); // A4
    }
    return true;
  } catch {
    return false;
  }
}

/** Fires an opt-in browser notification when the tab is hidden and permission is already granted. */
export function notifyTurn(tableId: string, gameName: string, s: Settings): boolean {
  if (!s.notifications) return false;
  if (typeof document === 'undefined' || !document.hidden) return false;
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return false;
  const label = gameName ? `${gameName.charAt(0).toUpperCase()}${gameName.slice(1)}` : 'Board Game Commons';
  const title = `Your turn — ${label}`;
  // The tag a push for this table carries, so whichever comes second takes the first one's place.
  const options = { body: `It is your turn at table ${shortId(tableId)}.`, tag: `bgc-table-${tableId}`, icon: '/icon.svg', data: { url: `/t/${tableId}` } };
  const here = () => {
    try {
      const n = new Notification(title, options);
      n.onclick = () => {
        window.focus();
        n.close();
      };
    } catch {
      // Android refuses a page's own notification, and has nothing else without a service worker.
    }
  };
  const worker = typeof navigator === 'undefined' ? undefined : navigator.serviceWorker;
  if (!worker) here();
  else void worker.getRegistration().then((reg) => (reg ? reg.showNotification(title, options) : here())).catch(here);
  return true;
}
