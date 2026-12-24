// Records one voice note. The microphone is asked for when a player first holds the button, never before, and is let go after each note.
import { VOICE_RATE } from './changer.ts';

export const NOTE_SECONDS = 30;

export type MicProblem = 'blocked' | 'none' | 'failed';
export interface Recorded {
  /** As the browser recorded it. */
  file: Blob;
  /** The same sound, mono at 16 kHz, for the voice changer. */
  pcm: Float32Array<ArrayBuffer>;
  seconds: number;
  /** Nobody spoke, or the microphone is off at the switch. */
  silent: boolean;
}
export interface Recording {
  /** Null when it was dropped first, or can't be read back. */
  stop(): Promise<Recorded | null>;
  drop(): void;
}

const TYPES = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4'];
/** The end of the last word is still on its way when a finger lifts. */
const TAIL_MS = 140;
/** Firefox can ask again each time a microphone opens, so there it is switched off, not closed, for this long. */
const KEEP_MS = 120_000;
const FIREFOX = /Firefox\//;

export const micProblem = (e: unknown): MicProblem => {
  const name = (e as { name?: string } | null)?.name;
  return name === 'NotAllowedError' || name === 'SecurityError' ? 'blocked' : name === 'NotFoundError' ? 'none' : 'failed';
};

let audio: AudioContext | null = null;
/** One for the page: browsers allow only a few. Call it from a touch or a key, or it stays asleep. */
export function audioContext(): AudioContext {
  audio ??= new AudioContext();
  if (audio.state !== 'running') void audio.resume().catch(() => undefined);
  return audio;
}

let mic: MediaStream | null = null;
/** One question at a time: a player can let go while the browser asks, and hold again. */
let opening: Promise<MediaStream> | null = null;
/** Recordings that hold the microphone now. The last one to let go closes it. */
let users = 0;
let closing: ReturnType<typeof setTimeout> | undefined;
export function closeMic() {
  clearTimeout(closing);
  for (const t of mic?.getTracks() ?? []) t.stop();
  mic = null;
}
async function openMic(): Promise<MediaStream> {
  clearTimeout(closing);
  const track = mic?.getAudioTracks()[0];
  if (mic && track?.readyState === 'live') {
    track.enabled = true;
    return mic;
  }
  if (!navigator.mediaDevices) throw new DOMException('No microphone here', 'NotFoundError');
  opening ??= navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } }).then((s) => (mic = s)).finally(() => (opening = null));
  return opening;
}
function restMic() {
  if (--users > 0) return;
  if (!FIREFOX.test(navigator.userAgent)) return closeMic();
  for (const t of mic?.getTracks() ?? []) t.enabled = false;
  closing = setTimeout(closeMic, KEEP_MS);
}

/** Any recording as mono 16 kHz samples. */
export async function samplesOf(file: Blob): Promise<Float32Array<ArrayBuffer>> {
  // Decoding in a context of this rate also changes the rate.
  const sound = await new OfflineAudioContext(1, 1, VOICE_RATE).decodeAudioData(await file.arrayBuffer());
  const out = new Float32Array(sound.length);
  for (let c = 0; c < sound.numberOfChannels; c++) {
    const from = sound.getChannelData(c);
    for (let i = 0; i < out.length; i++) out[i] += from[i] / sound.numberOfChannels;
  }
  return out;
}

/** The loudest twentieth of a second. */
export function loudest(pcm: Float32Array): number {
  const n = VOICE_RATE / 20;
  let best = 0;
  for (let i = 0; i + n <= pcm.length; i += n) {
    let sum = 0;
    for (let k = i; k < i + n; k++) sum += pcm[k] * pcm[k];
    best = Math.max(best, sum / n);
  }
  return Math.sqrt(best);
}

/** Starts recording, asking for the microphone if need be. `onLevel` hears how loud it is, 0 to 1, about 16 times a second. `onLimit` says it
 * is full: the microphone is closed, and what was said waits for stop() or drop(). `onLost` says the microphone went away. */
export async function record({ onLevel, onLimit, onLost }: { onLevel: (level: number, seconds: number) => void; onLimit: () => void; onLost: () => void }): Promise<Recording> {
  const ctx = audioContext();
  users++;
  let stream: MediaStream;
  try {
    stream = await openMic();
  } catch (e) {
    users--;
    throw e;
  }
  let recorder: MediaRecorder;
  const parts: Blob[] = [];
  try {
    const mimeType = TYPES.find((t) => MediaRecorder.isTypeSupported(t));
    recorder = new MediaRecorder(stream, { mimeType, audioBitsPerSecond: 24_000 });
    recorder.ondataavailable = (e) => { if (e.data.size) parts.push(e.data); };
    await new Promise<void>((done, fail) => {
      recorder.onstart = () => done();
      recorder.onerror = () => fail(new Error('The recorder stopped.'));
      recorder.start();
    });
  } catch (e) {
    restMic();
    throw e;
  }
  const source = ctx.createMediaStreamSource(stream), meter = ctx.createAnalyser(), wave = new Float32Array(1024);
  meter.fftSize = wave.length;
  source.connect(meter);
  const began = performance.now();
  const timer = setInterval(() => {
    meter.getFloatTimeDomainData(wave);
    const seconds = (performance.now() - began) / 1000;
    onLevel(Math.min(1, Math.sqrt(wave.reduce((n, x) => n + x * x, 0) / wave.length) * 7), seconds);
    if (seconds >= NOTE_SECONDS) {
      void halt();
      onLimit();
    }
  }, 60);
  let over = false;
  const track = stream.getAudioTracks()[0];
  const lost = () => { if (!over) onLost(); };
  track?.addEventListener('ended', lost);
  let halted: Promise<void> | null = null;
  /** Closes the microphone. Resolves once all of the sound has arrived. */
  const halt = () => (halted ??= (async () => {
    clearInterval(timer);
    track?.removeEventListener('ended', lost);
    source.disconnect();
    if (recorder.state !== 'inactive') await new Promise<void>((done) => { recorder.onstop = () => done(); recorder.stop(); });
    restMic();
  })());
  return {
    async stop() {
      if (over) return null;
      if (!halted) await new Promise((done) => setTimeout(done, TAIL_MS));
      if (over) return null; // dropped in that moment
      over = true;
      await halt();
      const file = new Blob(parts, { type: recorder.mimeType });
      const pcm = await samplesOf(file).catch(() => null);
      return pcm && { file, pcm, seconds: pcm.length / VOICE_RATE, silent: loudest(pcm) < 0.006 };
    },
    drop() {
      if (over) return;
      over = true;
      recorder.ondataavailable = null;
      parts.length = 0;
      void halt();
    },
  };
}
