// A card slapped on felt, by the raw Web Audio API: a few standing voices, each with its own loudness and side of the table, so a hard throw to the
// left sounds like one and a quick trick never cuts itself off. Every other sound goes through Howler. Nothing here fetches: the frame's CSP
// refuses it, so a recording is decoded from the bundle's own data: URI.
import { Howler } from 'howler';
import { voicing } from './pulses.ts';
import { sound } from './sound.ts';

const VOICES = 8;
/** A browser that has not let the page make a sound yet may do so later. A slap this late, in ms, is not heard at all. */
const LATE = 200;

interface Voice { gain: GainNode; pan: StereoPannerNode | null; src: AudioBufferSourceNode | null }
let voices: Voice[] = [];
let next = 0;
let made: AudioBuffer | null = null;
const decoded = new Map<string, AudioBuffer | null>();

/** Until a recording is ready: paper over a low thump, 90 ms long. */
function slap(a: AudioContext): AudioBuffer {
  if (made) return made;
  made = a.createBuffer(1, Math.round(a.sampleRate * 0.09), a.sampleRate);
  const d = made.getChannelData(0);
  let low = 0;
  for (let i = 0; i < d.length; i++) {
    const t = i / a.sampleRate;
    low += (Math.random() * 2 - 1 - low) * 0.35;
    d[i] = low * Math.exp(-t * 75) * 0.75 + Math.sin(t * Math.PI * 2 * (150 - t * 500)) * Math.exp(-t * 48) * 0.4;
  }
  return made;
}

function take(a: AudioContext, src: string): AudioBuffer | null {
  if (decoded.has(src)) return decoded.get(src)!;
  decoded.set(src, null);
  if (src.startsWith('data:')) {
    const bytes = Uint8Array.from(atob(src.slice(src.indexOf(',') + 1)), (c) => c.charCodeAt(0));
    a.decodeAudioData(bytes.buffer).then((b) => decoded.set(src, b), () => {});
  }
  return null;
}

/** Plays one landing, from a recording if `src` has been decoded by now. The caller has checked that the table is not muted. */
export function impact(hard: number, at: number, src?: string): void {
  // Howler makes the audio context with the first sound. Its output is ours too, so its mute covers both.
  sound();
  const a = Howler.ctx;
  if (!a) return;
  const strike = () => {
    if (!voices.length) voices = Array.from({ length: VOICES }, (): Voice => {
      const [gain, pan] = [a.createGain(), a.createStereoPanner?.() ?? null];
      (pan ? gain.connect(pan) : gain).connect(Howler.masterGain);
      return { gain, pan, src: null };
    });
    const v = voices[next++ % VOICES];
    const { gain, rate, pan } = voicing(hard, at, Math.random());
    v.src?.stop();
    v.src = a.createBufferSource();
    v.src.buffer = (src && take(a, src)) || slap(a);
    v.src.playbackRate.value = rate;
    v.gain.gain.value = gain;
    if (v.pan) v.pan.pan.value = pan;
    v.src.connect(v.gain);
    v.src.start();
  };
  if (a.state === 'running') return strike();
  // Howler puts the audio to sleep after half a minute of quiet.
  const asked = performance.now();
  a.resume().then(() => performance.now() - asked < LATE && strike(), () => {});
}
