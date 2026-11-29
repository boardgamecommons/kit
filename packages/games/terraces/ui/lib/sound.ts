// Howler.js feedback sounds. The frame CSP blocks XHR and media elements, so every sound is bundled audio that
// esbuild turns into a data: URI (bgc's bundler does this for .wav, .mp3, .ogg and .webm imports) and Howler
// decodes it with Web Audio. html5: true would need a media element, which the CSP refuses.
import { Howl, Howler } from 'howler';
import tap from './tap.wav';

let muted = false;
const sounds = new Map<string, Howl>();

/** `format` is the file type: a data: URI has no extension for Howler to read it from. */
export function sound(src: string = tap, format = 'wav'): Howl {
  let h = sounds.get(src);
  if (!h) sounds.set(src, (h = new Howl({ src: [src], format: [format], html5: false })));
  return h;
}

/** Plays a sound unless muted. Rate rises with `step`, for a rising-pitch streak. */
export function play(step = 0, src?: string, format?: string): void {
  if (muted) return;
  const h = sound(src, format);
  h.rate(1 + Math.min(step, 8) * 0.08);
  h.play();
}

export const setMuted = (m: boolean) => {
  muted = m;
  Howler.mute(m);
};
export const isMuted = () => muted;
