// Character voices, from the page's side. Nothing here loads a file until start() is called, and start() downloads only when told to:
// the files are 66 MB, so that is always the player's own choice.
import type { FigureId } from '@boardgamecommons/core';

export type ToWorker = { t: 'open'; download: boolean } | { t: 'change'; id: number; pcm: Float32Array<ArrayBuffer>; figure: FigureId };
export type FromWorker =
  | { t: 'progress'; share: number }
  | { t: 'ready' }
  | { t: 'missing' }
  | { t: 'failed'; error: string }
  | { t: 'changed'; id: number; pcm?: Float32Array<ArrayBuffer>; error?: string };

/** `missing`: the files were kept once and the browser has cleared them. `failed`: a download or a start that can be tried again. */
export type ChangerState = { at: 'off' | 'opening' | 'ready' | 'missing' | 'failed' } | { at: 'downloading'; share: number };

/** What a recording must be before it is changed, and what comes back. */
export const VOICE_RATE = 16_000;

type Port = Pick<Worker, 'postMessage' | 'terminate' | 'onmessage' | 'onerror'>;

export function createChanger(newWorker: () => Port = () => new Worker('/voice/worker.js', { type: 'module' })) {
  let state: ChangerState = { at: 'off' };
  let port: Port | null = null;
  let next = 0;
  const waiting = new Map<number, { done: (pcm: Float32Array<ArrayBuffer>) => void; fail: (e: Error) => void }>();
  const listeners = new Set<() => void>();

  const set = (s: ChangerState) => {
    state = s;
    for (const l of listeners) l();
  };
  const close = (s: ChangerState) => {
    port?.terminate();
    port = null;
    for (const { fail } of waiting.values()) fail(new Error('The voice changer stopped.'));
    waiting.clear();
    set(s);
  };

  return {
    state: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    /** Gets the voices ready. `download` only when the player has just asked for it; without it, files that aren't kept leave it `missing`. */
    start({ download }: { download: boolean }) {
      if (port) return;
      set(download ? { at: 'downloading', share: 0 } : { at: 'opening' });
      const mine = (port = newWorker());
      mine.onerror = () => port === mine && close({ at: 'failed' });
      mine.onmessage = ({ data }: MessageEvent<FromWorker>) => {
        if (port !== mine) return;
        if (data.t === 'progress') set(data.share < 1 ? { at: 'downloading', share: data.share } : { at: 'opening' });
        else if (data.t === 'ready') set({ at: 'ready' });
        else if (data.t === 'missing' || data.t === 'failed') close({ at: data.t });
        else {
          const w = waiting.get(data.id);
          waiting.delete(data.id);
          if (data.pcm) w?.done(data.pcm);
          else w?.fail(new Error(data.error));
        }
      };
      mine.postMessage({ t: 'open', download } satisfies ToWorker);
    },
    /** Stops a download, or lets go of about 300 MB of memory. What was kept stays kept. */
    stop: () => close({ at: 'off' }),
    /** `pcm` (mono, 16 kHz) in the voice of `figure`, the same length. Rejects if it can't, and never gives back the player's own voice instead. */
    change(pcm: Float32Array<ArrayBuffer>, figure: FigureId): Promise<Float32Array<ArrayBuffer>> {
      if (!port || state.at !== 'ready') return Promise.reject(new Error('The voices are not ready.'));
      const id = next++;
      port.postMessage({ t: 'change', id, pcm, figure } satisfies ToWorker);
      return new Promise((done, fail) => waiting.set(id, { done, fail }));
    },
  };
}
export type Changer = ReturnType<typeof createChanger>;
