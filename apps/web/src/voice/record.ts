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
  return (mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } }));
}
function restMic() {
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

/** Starts recording, asking for the microphone if need be. `onLevel` hears how loud it is, 0 to 1, about 16 times a second. */
export async function record({ onLevel, onLimit }: { onLevel: (level: number, seconds: number) => void; onLimit: () => void }): Promise<Recording> {
  const ctx = audioContext();
  const stream = await openMic();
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
    closeMic();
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
      clearInterval(timer);
      onLimit();
    }
  }, 60);
  let over = false;
  const end = () => {
    over = true;
    clearInterval(timer);
    source.disconnect();
  };
  return {
    async stop() {
      if (over) return null;
      clearInterval(timer);
      await new Promise((done) => setTimeout(done, TAIL_MS));
      if (over) return null; // dropped in that moment
      end();
      if (recorder.state !== 'inactive') await new Promise<void>((done) => { recorder.onstop = () => done(); recorder.stop(); });
      restMic();
      const file = new Blob(parts, { type: recorder.mimeType });
      const pcm = await samplesOf(file).catch(() => null);
      return pcm && { file, pcm, seconds: pcm.length / VOICE_RATE, silent: loudest(pcm) < 0.006 };
    },
    drop() {
      if (over) return;
      end();
      recorder.ondataavailable = null;
      if (recorder.state !== 'inactive') recorder.stop();
      restMic();
    },
  };
}
