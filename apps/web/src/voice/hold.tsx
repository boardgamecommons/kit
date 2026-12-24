// Hold to talk: hold to record and let go to send; slide left and let go to delete; slide up, or only tap, to keep recording with no finger down.
// Space held works like a finger, Enter records hands-free, and Escape deletes. Each step has a sound and a movement as well as a vibration,
// because Firefox on Android and every iPhone browser never vibrate.
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { NOTE_SECONDS, audioContext, closeMic, micProblem, record, type MicProblem, type Recorded, type Recording } from './record.ts';

/** How far a finger goes, in CSS pixels, before a slide counts. */
const DELETE_AT = 110;
const LOCK_AT = 72;
/** A press shorter than this is a tap. */
const TAP_MS = 380;

/** `ending`: let go, and the last of the sound is still coming in. */
type Phase = 'idle' | 'arming' | 'held' | 'free' | 'ending';
type Press = { id: number | 'key'; x: number; y: number; at: number };

export type TalkProblem = MicProblem | 'silent' | 'unreadable' | 'lost';
const SAYS: Record<TalkProblem, string> = {
  blocked: 'The microphone is blocked. Allow it for this site, then hold again.',
  none: 'No microphone found.',
  failed: 'The microphone didn’t open. Try again.',
  silent: 'Nothing was heard. Check the microphone.',
  unreadable: 'That recording didn’t work. Try again.',
  lost: 'The microphone stopped. Nothing was sent.',
};

/** A vibration, then blips of [frequency, start, length] in seconds. */
const CUES = {
  start: [[18], [[520, 0, 0.05], [780, 0.05, 0.07]]],
  near: [[8], [[300, 0, 0.02]]],
  lock: [[12, 35, 22], [[900, 0, 0.02], [1300, 0.045, 0.03]]],
  send: [[12], [[660, 0, 0.04], [990, 0.04, 0.1]]],
  drop: [[30, 40, 30], [[320, 0, 0.06], [210, 0.07, 0.1]]],
} satisfies Record<string, [number[], [number, number, number][]]>;

function cue(name: keyof typeof CUES, muted: boolean) {
  const [buzz, blips] = CUES[name];
  navigator.vibrate?.(buzz);
  if (muted) return;
  const ctx = audioContext();
  for (const [hz, at, long] of blips) {
    const tone = ctx.createOscillator(), loud = ctx.createGain(), t = ctx.currentTime + at;
    tone.type = 'triangle';
    tone.frequency.value = hz;
    loud.gain.setValueAtTime(0.0001, t);
    loud.gain.exponentialRampToValueAtTime(0.14, t + 0.006);
    loud.gain.exponentialRampToValueAtTime(0.0008, t + long);
    tone.connect(loud).connect(ctx.destination);
    tone.start(t);
    tone.stop(t + long + 0.02);
  }
}

const BIN = <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13" />;
const MIC = <><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0014 0M12 18v3" /></>;

// Styles of its own, so app.css, which every visit loads, doesn't carry them. The button stays under the finger while the row changes around it.
const CSS = `
.talk { --talk-level: 0; position: relative; display: flex; align-items: center; justify-content: flex-end; gap: var(--bgc-space-2); min-height: 56px; -webkit-user-select: none; user-select: none; }
.talk .talk-button, .talk .talk-button:hover:not(:disabled) { color: var(--shell-on-accent, var(--bgc-on-accent)); background: var(--shell-accent, var(--bgc-accent)); border-color: transparent; }
.talk-button { position: relative; flex: none; width: 56px; height: 56px; padding: 0; border-radius: 50%; touch-action: none; -webkit-touch-callout: none; transition: scale 150ms, background-color 150ms; }
.talk-button:active:not(:disabled) { transform: none; }
.talk[data-phase="held"] .talk-button { scale: 1.18; box-shadow: 0 0 0 calc(4px + var(--talk-level) * 14px) color-mix(in srgb, var(--shell-accent, var(--bgc-accent)) 30%, transparent); }
.talk[data-deleting] .talk-button:hover:not(:disabled), .talk[data-deleting] .talk-button { background: var(--bgc-btn-danger-bg); color: var(--bgc-btn-danger-fg); }
.talk-time { flex: none; font-variant-numeric: tabular-nums; font-weight: 600; }
.talk-wave { flex: 1; min-width: 0; height: 32px; display: flex; align-items: center; justify-content: flex-end; gap: 2px; overflow: hidden; }
.talk-wave i { flex: none; width: 3px; height: calc(var(--bar, 0.08) * 100%); border-radius: 2px; background: var(--shell-accent, var(--bgc-accent)); }
.talk-slide { flex: none; font-size: var(--bgc-text-sm); font-weight: 600; color: var(--shell-ink-soft, var(--bgc-ink-soft)); }
.talk-lock { position: absolute; right: 6px; bottom: calc(100% + 20px); width: 44px; height: 56px; display: grid; place-items: center; border-radius: 22px; border: 1px solid var(--shell-control-border, var(--bgc-control-border)); background: var(--shell-surface, var(--bgc-surface)); }
.talk-lock[data-near] { border-color: var(--shell-accent, var(--bgc-accent)); color: var(--shell-accent, var(--bgc-accent)); }
`;

const allowed = () => navigator.permissions?.query({ name: 'microphone' as PermissionName }).then((p) => p.state === 'granted', () => false) ?? Promise.resolve(false);
const clock = (s: number) => `0:${String(Math.floor(s)).padStart(2, '0')}`;

export function HoldToTalk({ onNote, onTalking, onActive, onProblem, muted = false, disabled = false }: {
  onNote(note: Recorded): void;
  /** The player's own voice, 0 to 1, while they record, and null when they stop. */
  onTalking?(level: number | null): void;
  /** True from the first touch until the recording has been handed over or thrown away. */
  onActive?(active: boolean): void;
  onProblem(text: string): void;
  /** The table's sound is off. */
  muted?: boolean;
  /** Throws away what is being recorded, too. */
  disabled?: boolean;
}) {
  const [phase, setPhase] = useState<Phase>('idle');
  const [seconds, setSeconds] = useState(0);
  const [full, setFull] = useState(false);
  const [slide, setSlide] = useState({ x: 0, y: 0 });
  const root = useRef<HTMLDivElement>(null);
  const wave = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const send = useRef<HTMLButtonElement>(null);
  const press = useRef<Press | null>(null);
  const live = useRef<{ phase: Phase; take: number; rec: Recording | null; deleting: boolean }>({ phase: 'idle', take: 0, rec: null, deleting: false });
  const props = useRef({ onNote, onTalking, onActive, onProblem, muted });
  props.current = { onNote, onTalking, onActive, onProblem, muted };

  const go = useCallback((next: Phase) => {
    live.current.phase = next;
    setPhase(next);
    setSlide({ x: 0, y: 0 });
    live.current.deleting = false;
    if (next === 'idle' || next === 'ending') props.current.onTalking?.(null);
    if (next === 'idle' || next === 'arming') props.current.onActive?.(next === 'arming');
  }, []);
  const drop = useCallback((quiet = false) => {
    const { rec, phase } = live.current;
    if (phase === 'idle' || phase === 'ending') return;
    live.current.take++; // a microphone still opening is let go when it arrives
    live.current.rec = null;
    rec?.drop();
    if (rec && !quiet) cue('drop', props.current.muted);
    go('idle');
  }, [go]);
  const finish = useCallback(async () => {
    const { rec } = live.current;
    if (!rec) return;
    live.current.rec = null;
    live.current.take++;
    // Not idle yet: the next hold would share a microphone that this one is about to close.
    go('ending');
    const note = await rec.stop().catch(() => null);
    go('idle');
    if (!note || note.silent) props.current.onProblem(SAYS[note ? 'silent' : 'unreadable']);
    else {
      cue('send', props.current.muted);
      props.current.onNote(note);
    }
    if (press.current) void again.current(false); // pressed again while the last of the sound came in
  }, [go]);

  const again = useRef<(handsFree: boolean) => Promise<unknown>>(async () => {});
  const begin = async (handsFree: boolean) => {
    if (live.current.phase !== 'idle') return;
    const take = ++live.current.take;
    setSeconds(0);
    setFull(false);
    go('arming');
    audioContext();
    const known = await allowed(), from = performance.now();
    let rec: Recording;
    try {
      if (take !== live.current.take) return;
      rec = await record({
        onLevel(level, s) {
          if (take !== live.current.take) return;
          setSeconds(s);
          root.current?.style.setProperty('--talk-level', level.toFixed(3));
          const bars = wave.current;
          if (bars?.firstElementChild) {
            const bar = bars.firstElementChild as HTMLElement;
            bar.style.setProperty('--bar', Math.max(0.08, level).toFixed(3));
            bars.append(bar); // the oldest bar becomes the newest
          }
          props.current.onTalking?.(level);
        },
        // Nothing goes out that nobody let go of. It stops there, and the player sends or deletes it.
        onLimit() {
          if (take !== live.current.take) return;
          press.current = null;
          setFull(true);
          props.current.onTalking?.(null);
          go('free');
        },
        onLost() {
          if (take !== live.current.take) return;
          press.current = null;
          drop();
          props.current.onProblem(SAYS.lost);
        },
      });
    } catch (e) {
      if (take !== live.current.take) return;
      go('idle');
      return props.current.onProblem(SAYS[micProblem(e)]);
    }
    if (take !== live.current.take) return rec.drop();
    // A finger that had to leave the button to allow the microphone hasn't tapped: nobody is recorded by surprise.
    // Some browsers can't say whether they will ask, so a microphone that opened at once counts as not asked.
    if (!known && performance.now() - from > TAP_MS && !press.current && !handsFree) {
      rec.drop();
      go('idle');
      return props.current.onProblem('Microphone ready. Hold to talk.');
    }
    live.current.rec = rec;
    cue('start', props.current.muted);
    go(press.current && !handsFree ? 'held' : 'free');
  };

  again.current = begin;

  const move = useCallback((x: number, y: number) => {
    if (live.current.phase !== 'held') return;
    // One way at a time, so a slide to delete can't also let go.
    const left = Math.min(0, x), up = Math.min(0, y), across = Math.abs(left) >= Math.abs(up);
    if (!across && up < -LOCK_AT) {
      cue('lock', props.current.muted);
      return go('free');
    }
    const deleting = across && left < -DELETE_AT;
    if (deleting !== live.current.deleting) {
      live.current.deleting = deleting;
      cue('near', props.current.muted);
    }
    setSlide(across ? { x: Math.max(left, -DELETE_AT - 40), y: 0 } : { x: 0, y: up });
  }, [go]);
  const lift = useCallback((taken: boolean) => {
    const p = press.current;
    press.current = null;
    if (!p || live.current.phase !== 'held') return;
    if (live.current.deleting) return drop();
    // A tap, or a phone that took the finger away: keep what was said, and let them choose.
    if (taken || performance.now() - p.at < TAP_MS) return go('free');
    void finish();
  }, [drop, finish, go]);

  // On the window, because the finger leaves the button, and a second finger must change nothing.
  useEffect(() => {
    const mine = (e: globalThis.PointerEvent) => press.current?.id === e.pointerId;
    const onMove = (e: globalThis.PointerEvent) => { if (mine(e)) move(e.clientX - press.current!.x, e.clientY - press.current!.y); };
    const onUp = (e: globalThis.PointerEvent) => { if (mine(e)) lift(false); };
    const onCancel = (e: globalThis.PointerEvent) => { if (mine(e)) lift(true); };
    const onKeyUp = (e: globalThis.KeyboardEvent) => { if (e.code === 'Space' && press.current?.id === 'key') { e.preventDefault(); lift(false); } };
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape' || live.current.phase === 'idle') return;
      e.preventDefault();
      e.stopPropagation(); // Escape would also close the drawer
      press.current = null;
      drop();
    };
    // A call, another app or another tab: nothing goes out that the player can't see going.
    const onHide = () => {
      if (document.hidden) onLeave();
    };
    // Another window has the keyboard now, so the key coming up will never be heard here. A game's page taking it is still this window, and
    // hands-free recording goes on while they play. While the browser asks for the microphone, only the press is over.
    const onBlur = () => {
      const key = press.current?.id === 'key';
      setTimeout(() => {
        if (!key && document.hasFocus()) return;
        if (live.current.phase === 'free' && document.hasFocus()) return;
        press.current = null;
        if (live.current.phase !== 'arming') drop();
      });
    };
    const onLeave = () => {
      press.current = null;
      drop(true);
      closeMic();
    };
    const still = (e: Event) => { if (press.current) e.preventDefault(); };
    addEventListener('pointermove', onMove);
    addEventListener('pointerup', onUp);
    addEventListener('pointercancel', onCancel);
    addEventListener('keyup', onKeyUp);
    addEventListener('keydown', onKey, true);
    addEventListener('contextmenu', still);
    addEventListener('touchmove', still, { passive: false });
    document.addEventListener('visibilitychange', onHide);
    addEventListener('blur', onBlur);
    addEventListener('pagehide', onLeave);
    return () => {
      removeEventListener('pointermove', onMove);
      removeEventListener('pointerup', onUp);
      removeEventListener('pointercancel', onCancel);
      removeEventListener('keyup', onKeyUp);
      removeEventListener('keydown', onKey, true);
      removeEventListener('contextmenu', still);
      removeEventListener('touchmove', still);
      document.removeEventListener('visibilitychange', onHide);
      removeEventListener('blur', onBlur);
      removeEventListener('pagehide', onLeave);
    };
  }, [drop, lift, move]);
  useEffect(() => () => {
    drop(true);
    closeMic();
  }, [drop]);
  useEffect(() => { if (disabled) drop(); }, [disabled, drop]);
  // The button that had the keyboard goes away as recording starts and ends, so its place is handed on.
  const was = useRef<Phase>('idle');
  useLayoutEffect(() => {
    if (phase === 'free') send.current?.focus({ preventScroll: true });
    else if (was.current === 'free' && document.activeElement === document.body) button.current?.focus({ preventScroll: true });
    was.current = phase;
  }, [phase]);

  const onPointerDown = (e: PointerEvent) => {
    if (e.button || press.current || disabled || (phase !== 'idle' && phase !== 'ending')) return;
    press.current = { id: e.pointerId, x: e.clientX, y: e.clientY, at: performance.now() };
    void begin(false);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (disabled || (e.code !== 'Space' && e.key !== 'Enter')) return;
    e.preventDefault();
    if (e.repeat || press.current) return;
    if (e.key === 'Enter') return void begin(true);
    press.current = { id: 'key', x: 0, y: 0, at: performance.now() };
    void begin(false);
  };
  const recording = phase === 'held' || phase === 'free';
  const deleting = slide.x < -DELETE_AT;
  const left = NOTE_SECONDS - seconds;
  return (
    <div ref={root} className="talk" data-testid="talk" data-phase={phase} data-deleting={deleting || undefined}>
      <style href="bgc-talk" precedence="default">{CSS}</style>
      {phase === 'free' && (
        <button type="button" className="quiet talk-delete" data-testid="talk-delete" aria-label="Delete recording" onClick={() => drop()}>
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{BIN}</svg>
        </button>
      )}
      {recording && (
        <>
          <span className="talk-time" data-testid="talk-time">{full ? clock(NOTE_SECONDS) : left < 6 ? `${Math.max(1, Math.ceil(left))} left` : clock(seconds)}</span>
          {/* Left of the wave, so the button never slides over it. */}
          {phase === 'held' && <span className="talk-slide" aria-hidden="true">{deleting ? 'Let go to delete' : 'Slide to delete'}</span>}
          <div ref={wave} className="talk-wave" aria-hidden="true">{Array.from({ length: 24 }, (_, i) => <i key={i} />)}</div>
        </>
      )}
      {phase === 'free' ? (
        <button ref={send} type="button" className="primary" data-testid="talk-send" onClick={() => void finish()}>Send</button>
      ) : (
        <>
          {phase === 'held' && slide.x > -20 && (
            <span className="talk-lock" data-near={slide.y < -LOCK_AT / 2 || undefined} aria-hidden="true">
              <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><rect x="6" y="11" width="12" height="9" rx="2" /><path d="M9 11V8a3 3 0 016 0v3" /></svg>
            </span>
          )}
          <button
            ref={button}
            type="button"
            className="talk-button"
            data-testid="talk-button"
            aria-label="Hold to talk"
            aria-busy={phase === 'arming' || phase === 'ending' || undefined}
            disabled={disabled}
            style={{ translate: `${slide.x}px ${slide.y}px` }}
            onPointerDown={onPointerDown}
            onKeyDown={onKeyDown}
            // A screen reader's own press comes as a bare click, with no pointer or key before it.
            onClick={(e) => { if (e.detail === 0 && !press.current) void begin(true); }}
          >
            <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{deleting ? BIN : MIC}</svg>
          </button>
        </>
      )}
      <span className="sr-only" role="status">{full && recording ? 'Recording is full' : recording ? 'Recording' : ''}</span>
    </div>
  );
}
