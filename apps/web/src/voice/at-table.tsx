// Voice notes at a table: the talk button, what others have just said, the notes in the chat, and the settings. The shell loads this file
// only at a table whose host offers voice, and hands it everything of its own that it needs.
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { FigureId } from '@boardgamecommons/core';
import type { SeatFigure } from '../seat-figure.tsx';
import { Switch } from '../switch.tsx';
import { createChanger } from './changer.ts';
import { CharacterVoice, KEY, characterVoice } from './character-voice.tsx';
import { deliver } from './deliver.ts';
import { HoldToTalk } from './hold.tsx';
import { VoiceNote, hush, type Talking, type VoiceNoteInfo } from './note.tsx';
import { setVoicePrefs, useVoicePrefs } from './prefs.ts';
import type { Recorded } from './record.ts';
import type { Answer, Outgoing } from './wire.ts';

/** One for the page: its worker holds about 300 MB while it is on. */
const changer = createChanger();
/** Off, on its way, or ready. A player who asked for their figure's voice is never sent in their own. */
function useChanger(): 'off' | 'waiting' | 'broken' | 'ready' {
  const { at } = useSyncExternalStore(changer.subscribe, changer.state);
  if (at === 'ready') return 'ready';
  if (at === 'failed' || at === 'missing') return 'broken';
  return at === 'off' && !characterVoice() ? 'off' : 'waiting';
}

/** A figure hears its player's voice at most this often. */
const TALK_MS = 60;
/** How a figure moves while its own player records. */
const MINE = 0.6;
/** How long a note stays above the table once it has played, or without being played. */
const AFTER_MS = 2500;
const UNPLAYED_MS = 9000;

export interface Heard {
  note: VoiceNoteInfo;
  seat: string;
  from: string;
  figure: FigureId;
  place: number;
}
export interface TalkBarProps {
  /** The page's own, so this file doesn't carry another. */
  Figure: typeof SeatFigure;
  figure: FigureId;
  /** Notes that came in while the page was open, oldest first, without those of anyone muted or blocked. */
  arrived: readonly Heard[];
  onHeard(id: string): void;
  send(note: Outgoing): Promise<Answer>;
  load(id: string): Promise<Blob>;
  newId(): string;
  /** How loud a player's voice is now, for the figure at their seat. `seat` is null for this player. 0 ends it. */
  onTalk(seat: string | null, level: number): void;
  onSettings(): void;
  /** From the first touch, which is also while the browser asks for the microphone, until the recording is over. */
  onRecording(on: boolean): void;
  /** Something lies over the bar, so nobody could stop a recording. */
  covered: boolean;
  /** The game's own sounds are off, so the button makes none either. */
  muted: boolean;
  /** The chat is set to this player's team. A note goes to the whole table, so the button is gone until they choose the table again. */
  teamOnly?: boolean;
}

const CSS = `
/* Neither the row nor its blur may hold what lies over the table, so that is placed on the table itself. */
.table:has(> .actionbar > .talk-bar) { position: relative; }
.table > .actionbar:has(> .talk-bar) { flex-wrap: nowrap; align-items: center; backdrop-filter: none; -webkit-backdrop-filter: none; }
.table > .actionbar:has(.talk:is([data-phase="held"], [data-phase="free"])) > :not(.talk-bar) { display: none; }
.talk-bar { flex: none; margin-left: auto; display: flex; align-items: center; justify-content: flex-end; gap: var(--bgc-space-3); }
.talk-bar:only-child, .talk-bar:has(.talk:is([data-phase="held"], [data-phase="free"])) { flex: 1; min-width: 0; }
.talk-bar > .talk { flex: 0 1 auto; min-width: 0; }
.talk-bar > .talk:is([data-phase="held"], [data-phase="free"]) { flex: 1; }
.talk-name { display: none; color: var(--shell-ink-soft, var(--bgc-ink-soft)); font-weight: 600; }
@media (min-height: 501px), (max-width: 599px) { .talk-bar:only-child:has(.talk:is([data-phase="idle"], [data-phase="arming"], [data-phase="ending"])) .talk-name { display: block; } }
.talk-above { position: absolute; left: var(--bgc-space-3); bottom: calc(72px + env(safe-area-inset-bottom) + var(--bgc-space-3)); z-index: 3; display: grid; gap: var(--bgc-space-2); justify-items: start; width: min(calc(100% - 2 * var(--bgc-space-3)), 22rem); pointer-events: none; }
.talk-above > * { pointer-events: auto; }
/* At the top, because a player's own pieces and cards are at the bottom. */
.talk-arrival { position: absolute; top: var(--bgc-space-2); left: var(--bgc-space-2); z-index: 3; width: min(calc(100% - 2 * var(--bgc-space-2)), 22rem); }
.table.flow .talk-above { bottom: calc(100% + var(--bgc-space-3)); }
.table.flow .talk-arrival { position: fixed; top: auto; bottom: calc(72px + env(safe-area-inset-bottom) + var(--bgc-space-2)); }
.talk-card { display: flex; align-items: center; gap: var(--bgc-space-2); max-width: 100%; margin: 0; padding: var(--bgc-space-2) var(--bgc-space-3); border-radius: var(--bgc-radius); border: 1px solid var(--bgc-chrome-border, var(--shell-line, var(--bgc-line))); background: var(--shell-surface, var(--bgc-surface)); color: var(--shell-ink, var(--bgc-ink)); box-shadow: 0 8px 24px rgb(0 0 0 / 0.42); font-size: var(--bgc-text-sm); }
.talk-card .note { flex: 1; min-width: 0; }
.talk-card:has(.note) { width: 100%; align-items: start; }
.talk-card .seat-figure { flex: none; width: 40px; height: 52px; }
.talk-card-from { display: flex; align-items: center; justify-content: space-between; gap: var(--bgc-space-2); font-weight: 600; overflow-wrap: anywhere; }
.talk-card-close { flex: none; min-width: var(--bgc-target); min-height: var(--bgc-target); padding: 0; }
.talk-card-body { flex: 1; min-width: 0; }
/* A phone on its side has width to spare and no height: the button stands beside the table, and recording lies over its edge. */
@media (max-height: 500px) and (min-width: 600px) {
  .table:has(> .actionbar > .talk-bar) { flex-direction: row; }
  .table:has(> .actionbar > .talk-bar) > .stagebox { min-width: 0; }
  .table > .actionbar:has(> .talk-bar) { flex-direction: column; justify-content: flex-end; width: calc(80px + env(safe-area-inset-right)); border-top: 0; border-left: 1px solid var(--bgc-chrome-border, var(--shell-line, var(--bgc-line))); }
  .table > .actionbar:has(> .talk-bar) > button { flex: none; width: 100%; min-width: 0; padding: 0 4px; }
  .talk-bar, .talk-bar:only-child, .talk-bar:has(.talk:is([data-phase="held"], [data-phase="free"])) { flex: none; }
  .talk-bar > .talk:is([data-phase="held"], [data-phase="free"]) { position: absolute; right: 0; bottom: 0; width: min(28rem, 70vw); padding: 8px calc(12px + env(safe-area-inset-right)) calc(8px + env(safe-area-inset-bottom)) var(--bgc-space-3); background: var(--shell-surface, var(--bgc-surface)); border-radius: var(--bgc-radius) 0 0 0; }
  .talk-above, .table.flow .talk-above { left: auto; right: calc(80px + env(safe-area-inset-right) + var(--bgc-space-3)); bottom: var(--bgc-space-3); width: 20rem; justify-items: end; }
  .table.flow .talk-arrival { bottom: var(--bgc-space-2); }
}
`;

/** What someone just said: it plays by itself if the player likes that, and goes once it has been heard. */
function Arrival({ Figure, heard, wait, load, onTalk, onGone }: { Figure: TalkBarProps['Figure']; heard: Heard; wait: boolean; load: TalkBarProps['load']; onTalk: TalkBarProps['onTalk']; onGone(): void }) {
  const { play, words } = useVoicePrefs();
  const { note, seat, from, figure, place } = heard;
  const [problem, setProblem] = useState('');
  const [state, setState] = useState<'new' | 'playing' | 'played'>('new');
  const [near, setNear] = useState(false);
  const gone = useRef(onGone);
  gone.current = onGone;
  const talking = useCallback((t: Talking | null) => {
    setState(t ? 'playing' : 'played');
    onTalk(seat, t?.level ?? 0);
  }, [onTalk, seat]);
  // A browser plays nothing before the page has been touched, and nobody hears a page they aren't looking at.
  const auto = play && !wait && navigator.userActivation?.hasBeenActive !== false && !document.hidden;
  useEffect(() => {
    if (state === 'playing' || near || wait) return;
    const timer = setTimeout(() => gone.current(), state === 'played' ? AFTER_MS : UNPLAYED_MS);
    return () => clearTimeout(timer);
  }, [state, near, wait]);
  return (
    <div className="talk-card" data-testid="voice-arrival" data-seat={seat} onPointerEnter={() => setNear(true)} onPointerLeave={() => setNear(false)} onFocus={() => setNear(true)} onBlur={() => setNear(false)}>
      <Figure id={figure} place={place} level={useLevel(seat)} />
      <div className="talk-card-body">
        <div className="talk-card-from">
          <span>{from}</span>
          <button type="button" className="quiet talk-card-close" aria-label={`Dismiss voice note from ${from}`} onClick={onGone}>
            <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M4 4l8 8M12 4L4 12" /></svg>
          </button>
        </div>
        <VoiceNote note={note} from={from} load={() => load(note.id)} play={auto && state === 'new'} onTalking={talking} onProblem={setProblem} showWords={words} />
        {problem && <p className="msg" role="alert">{problem}</p>}
      </div>
    </div>
  );
}

// The loudness of the voice playing now, for a figure outside React's own updates.
const levels = new Map<string, (level: number) => void>();
function useLevel(seat: string) {
  return useCallback((hear: (level: number) => void) => {
    levels.set(seat, hear);
    return () => void (levels.get(seat) === hear && levels.delete(seat));
  }, [seat]);
}

/** What went wrong with one note, or with the microphone. */
type Problem = { of: string; error: string; again?: () => void };

export function TalkBar({ Figure, figure, arrived, onHeard, send, load, newId, onTalk, onSettings, onRecording, muted, covered, teamOnly = false }: TalkBarProps) {
  const voices = useChanger();
  /** Notes on their way. */
  const [checking, setChecking] = useState(0);
  const [problems, setProblems] = useState<Problem[]>([]);
  /** A note that can be sent again stays until the player sends or dismisses it. The rest makes way for what comes next. */
  const problem = (next?: Problem) => setProblems((all) => [...all.filter((p) => p.again && p.of !== next?.of), ...(next ? [next] : [])]);
  const settle = (of: string) => setProblems((all) => all.filter((p) => p.of !== of));
  const [recording, setRecording] = useState(false);
  const now = useRef({ figure, send, onTalk, onRecording, live: true });
  now.current = { ...now.current, figure, send, onTalk, onRecording };
  useEffect(() => {
    now.current.live = true;
    if (characterVoice() && changer.state().at === 'off') changer.start({ download: false });
    // Turned on or off in another tab.
    const elsewhere = (e: StorageEvent) => {
      if (e.key !== KEY && e.key !== null) return;
      if (!characterVoice()) changer.stop();
      else if (changer.state().at === 'off') changer.start({ download: false });
    };
    addEventListener('storage', elsewhere);
    return () => {
      removeEventListener('storage', elsewhere);
      now.current.live = false;
      hush();
    };
  }, []);

  const last = useRef(0);
  const talk = useCallback((seat: string | null, level: number) => {
    const t = performance.now();
    if (level > 0 && t - last.current < TALK_MS) return;
    last.current = t;
    now.current.onTalk(seat, level);
    if (seat !== null) levels.get(seat)?.(level);
  }, []);
  // The game's page is told only that this player is talking. How loud they are, in a recording they may yet delete, is their own.
  const saying = useRef(false);
  const mine = useCallback((level: number | null) => {
    if (saying.current === (level !== null)) return;
    saying.current = level !== null;
    if (saying.current) hush(); // or the microphone hears the note that is playing
    now.current.onTalk(null, saying.current ? MINE : 0);
  }, []);
  /** Whose voice this recording goes in, as it was when it began. Trying again doesn't ask again. */
  const inCharacter = useRef(false);
  const active = useCallback((on: boolean) => {
    if (on) inCharacter.current = changer.state().at !== 'off' || characterVoice();
    setRecording(on);
    now.current.onRecording(on);
  }, []);

  /** The last note's way out. A player can talk again meanwhile, and their notes arrive in the order they said them. */
  const out = useRef<Promise<void>>(Promise.resolve());
  const deliverNote = (id: string, note: Recorded, changed: boolean) => {
    setChecking((n) => n + 1);
    out.current = out.current.then(() => sendOut(id, note, changed)).finally(() => setChecking((n) => n - 1));
  };
  const sendOut = async (id: string, note: Recorded, changed: boolean) => {
    if (!now.current.live) return;
    const answer = await deliver(id, note, {
      figure: now.current.figure,
      change: changed ? changer.change : undefined,
      send: (out) => now.current.send(out),
    }).catch((): Answer => ({ error: changed && changer.state().at !== 'ready' ? 'Character voice is off. Your voice note wasn’t sent.' : 'Your voice note wasn’t sent.', again: true }));
    if (!now.current.live) return;
    if (!('error' in answer)) return;
    problem({ of: id, error: answer.error, again: answer.again ? () => {
      settle(id);
      deliverNote(id, note, changed);
    } : undefined });
  };

  const next = arrived[0];
  return (
    <div className="talk-bar" data-testid="talk-bar">
      <style href="bgc-talk-bar" precedence="default">{CSS}</style>
      {!teamOnly && <span className="talk-name" aria-hidden="true">Hold to talk</span>}
      {!teamOnly && <HoldToTalk
        onNote={(note) => {
          problem();
          deliverNote(newId(), note, inCharacter.current);
        }}
        onTalking={mine}
        onActive={active}
        onProblem={(error) => problem({ of: 'microphone', error })}
        muted={muted}
        disabled={covered || voices === 'waiting' || voices === 'broken'}
      />}
      <div className="talk-above">
        <div role="status" className={checking || voices === 'waiting' ? 'talk-card' : 'sr-only'} data-testid="talk-status">
          {checking ? 'Checking words' : voices === 'waiting' ? 'Getting voices ready' : ''}
        </div>
        {voices === 'broken' && (
          <div className="talk-card" data-testid="talk-voices">
            <span>Character voice isn’t ready.</span>
            <button type="button" className="secondary" onClick={onSettings}>Voice settings</button>
          </div>
        )}
        {problems.map(({ of, error, again }) => (
          <div key={of} className="talk-card" data-testid="talk-problem">
            <span role="alert">{error}</span>
            {again && !recording && <button type="button" className="secondary" data-testid="talk-again" onClick={again}>Try again</button>}
            <button type="button" className="quiet talk-card-close" aria-label="Dismiss" onClick={() => settle(of)}>
              <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M4 4l8 8M12 4L4 12" /></svg>
            </button>
          </div>
        ))}
      </div>
      <span className="sr-only" role="status" data-testid="talk-heard">{next ? `${next.from}, voice note: ${next.note.words.map((w) => w ?? 'scream').join(' ')}` : ''}</span>
      <div className="talk-arrival">
        {next && <Arrival key={next.note.id} Figure={Figure} heard={next} wait={recording} load={load} onTalk={talk} onGone={() => onHeard(next.note.id)} />}
      </div>
    </div>
  );
}

/** A note in the chat, in place of its words. */
export function ChatNote({ note, from, seat, load, onTalk }: { note: VoiceNoteInfo; from: string; seat: string; load(id: string): Promise<Blob>; onTalk(seat: string, level: number): void }) {
  const { words } = useVoicePrefs();
  const [problem, setProblem] = useState('');
  const last = useRef(0);
  return (
    <>
      <VoiceNote note={note} from={from} showWords={words} load={() => {
        setProblem('');
        return load(note.id);
      }} onProblem={setProblem} onTalking={(t) => {
        const at = performance.now();
        if (t && at - last.current < TALK_MS) return;
        last.current = at;
        onTalk(seat, t?.level ?? 0);
      }} />
      {problem && <p className="msg" role="alert">{problem}</p>}
    </>
  );
}

export function VoiceSettings({ figure, muted }: { figure: FigureId; muted: boolean }) {
  const { play, words } = useVoicePrefs();
  return (
    <div className="chat-switches" data-testid="voice-settings">
      <Switch id="voice-play" label="Play voice notes as they arrive" on={play} onChange={(on) => setVoicePrefs({ play: on })} />
      <Switch id="voice-words" label="Show their words" on={words} onChange={(on) => setVoicePrefs({ words: on })} />
      <CharacterVoice changer={changer} figure={figure} muted={muted} />
    </div>
  );
}
