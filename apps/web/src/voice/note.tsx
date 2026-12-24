// One voice note in the chat: its wave, its length and its words. One plays at a time. Its loudness goes to `onTalking`, so the sender's
// figure moves to their real voice.
import { useEffect, useRef, useState } from 'react';
import { audioContext } from './record.ts';

export interface VoiceNoteInfo {
  id: string;
  seconds: number;
  /** How loud it is along the way, 0 to 1. */
  levels: readonly number[];
  /** What was said, in order. Null is a word that was refused: the note has a scream there, and nothing here says what the word was. */
  words: readonly (string | null)[];
  /** When each scream starts and ends, in seconds. */
  screams?: readonly (readonly [number, number])[];
}

export type Talking = { level: number; scream: boolean };

let playing: { stop(): void } | null = null;
/** Stops whichever note is playing: for a recording that starts, or a player who has just been muted. */
export const hush = () => playing?.stop();

/** Plays a note to its end. Resolves when it ends or is stopped, and rejects if it can't be played. */
export async function playNote(file: Blob, note: VoiceNoteInfo, onStep: (share: number, talking: Talking | null) => void): Promise<void> {
  hush();
  const ctx = audioContext();
  let stopped = false;
  const me = { stop: () => { stopped = true; } };
  playing = me;
  let sound: AudioBuffer;
  try {
    sound = await ctx.decodeAudioData(await file.arrayBuffer());
  } catch (e) {
    if (playing === me) playing = null;
    throw e;
  }
  if (stopped) return;
  await new Promise<void>((done) => {
    const source = ctx.createBufferSource(), meter = ctx.createAnalyser(), wave = new Float32Array(1024), began = ctx.currentTime;
    meter.fftSize = wave.length;
    source.buffer = sound;
    source.connect(meter).connect(ctx.destination);
    let next = 0, over = false;
    const end = () => {
      if (over) return;
      over = true;
      cancelAnimationFrame(next);
      clearTimeout(late);
      source.onended = null;
      try { source.stop(); } catch {} // it had not started
      if (playing === me) playing = null;
      onStep(0, null);
      done();
    };
    // A phone can take the sound away without saying that it ended.
    const late = setTimeout(end, sound.duration * 1000 + 1500);
    const step = () => {
      meter.getFloatTimeDomainData(wave);
      const at = ctx.currentTime - began;
      onStep(Math.min(1, at / sound.duration), {
        level: Math.min(1, Math.sqrt(wave.reduce((n, x) => n + x * x, 0) / wave.length) * 6),
        scream: note.screams?.some(([from, to]) => at >= from && at < to) ?? false,
      });
      next = requestAnimationFrame(step);
    };
    me.stop = end;
    source.onended = end;
    source.start();
    step();
  });
}

const GLYPHS = ['#', '@', '!', '%'];
/** Always the same size, so it never tells how long the word was. */
const Scream = ({ now }: { now: boolean }) => (
  <span className="note-scream" role="img" aria-label="scream" data-testid="note-scream" data-now={now || undefined}>
    {GLYPHS.map((g, i) => <i key={g} aria-hidden="true" style={{ animationDelay: `${i * 120}ms` }}>{g}</i>)}
  </span>
);

const length = (s: number) => `0:${String(Math.max(1, Math.round(s))).padStart(2, '0')}`;

const CSS = `
.note { display: grid; gap: var(--bgc-space-1); }
.note-play { display: flex; align-items: center; gap: var(--bgc-space-2); width: 100%; min-height: var(--bgc-target); padding: 0 var(--bgc-space-2); }
.note-wave { flex: 1; min-width: 0; height: 28px; display: flex; align-items: center; gap: 2px; overflow: hidden; }
.note-wave i { flex: 1 1 2px; max-width: 7px; height: calc(max(0.08, var(--bar)) * 100%); border-radius: 2px; background: currentColor; opacity: 0.4; }
.note-wave i[data-past] { opacity: 1; }
.note-time { flex: none; font-variant-numeric: tabular-nums; }
.note-words { margin: 0; font-size: var(--bgc-text-sm); overflow-wrap: anywhere; }
.note-scream { display: inline-flex; justify-content: center; width: 4.2em; margin: 0 0.5em; font-weight: 900; vertical-align: -0.1em; user-select: none; }
.note-scream i { width: 1em; text-align: center; font-style: normal; animation: note-hop 1.1s infinite; }
.note-scream i:nth-child(odd) { color: var(--shell-accent, var(--bgc-accent)); }
.note-scream i:nth-child(even) { color: var(--bgc-danger); }
.note-scream[data-now] { scale: 1.14; }
@keyframes note-hop { 30% { transform: translateY(-0.25em) rotate(-10deg); } 60% { transform: none; } }
@media (prefers-reduced-motion: reduce) { .note-scream i { animation: none; } .note-scream[data-now] { scale: none; } }
[data-motion="off"] .note-scream i { animation: none; }
`;

export function VoiceNote({ note, from, load, onTalking, onProblem, showWords = true, play = false }: {
  note: VoiceNoteInfo;
  /** Who sent it, as the chat names them. */
  from: string;
  load(): Promise<Blob>;
  onTalking?(talking: Talking | null): void;
  onProblem(text: string): void;
  showWords?: boolean;
  /** Plays it now, without a tap. */
  play?: boolean;
}) {
  const [at, setAt] = useState<{ share: number; scream: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const mine = useRef(false);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
      if (mine.current) hush();
    };
  }, []);
  const toggle = async () => {
    if (mine.current) return hush();
    if (busy) return;
    setBusy(true);
    audioContext(); // while this is still the player's own touch
    try {
      const file = await load();
      if (!live.current) return;
      setBusy(false);
      mine.current = true;
      await playNote(file, note, (share, talking) => {
        onTalking?.(talking);
        if (live.current) setAt(talking && { share, scream: talking.scream });
      });
    } catch {
      if (live.current) onProblem('That voice note didn’t play. Try again.');
    } finally {
      mine.current = false;
      if (live.current) setBusy(false);
    }
  };
  const start = useRef(toggle);
  start.current = toggle;
  useEffect(() => {
    if (play && !mine.current) void start.current();
  }, [play]);
  return (
    <div className="note" data-testid="voice-note" data-playing={at ? true : undefined}>
      <style href="bgc-note" precedence="default">{CSS}</style>
      <button type="button" className="quiet note-play" data-testid="note-play" aria-label={`${at ? 'Stop' : 'Play'} voice note from ${from}, ${Math.max(1, Math.round(note.seconds))} seconds`} aria-busy={busy || undefined} onClick={() => void toggle()}>
        <svg viewBox="0 0 20 20" width="18" height="18" fill="currentColor" aria-hidden="true"><path d={at ? 'M5 4h3.5v12H5zM11.5 4H15v12h-3.5z' : 'M6 4l10 6-10 6z'} /></svg>
        <span className="note-wave" aria-hidden="true">
          {note.levels.map((level, i) => <i key={i} data-past={at && i / note.levels.length <= at.share ? true : undefined} style={{ ['--bar' as string]: level }} />)}
        </span>
        <span className="note-time" aria-hidden="true">{length(note.seconds)}</span>
      </button>
      {showWords && note.words.length > 0 && (
        <p className="note-words" data-testid="note-words">{note.words.map((w, i) => <span key={i}>{w === null ? <Scream now={at?.scream ?? false} /> : w}{' '}</span>)}</p>
      )}
    </div>
  );
}
