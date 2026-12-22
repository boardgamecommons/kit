// Pictures from a game's assets/ folder, shared by both renderers.
type Entry = { img: HTMLImageElement; ready: boolean; waiting: Set<() => void> };
const images = new Map<string, Entry>();
let ready = 0;

/** How many pictures have arrived. The stage reports it, so checks can prove assets/ reached the GPU. */
export const imagesReady = (): number => ready;

/** The picture once it has arrived, else null, with `done` called when it does. The frame's CSP has no connect-src, so it is an <img>, never a fetch. */
export function image(src: string, done: () => void): HTMLImageElement | null {
  let e = images.get(src);
  if (!e) {
    const img = new Image();
    const made: Entry = { img, ready: false, waiting: new Set() };
    e = made;
    images.set(src, made);
    // The frame's origin is opaque, so its own assets/ are cross-origin to it. WebGL refuses an image that was not
    // loaded with CORS ("contains cross-origin data"); the Reference host answers with access-control-allow-origin: *.
    img.crossOrigin = 'anonymous';
    img.src = src;
    img.decode().then(
      () => {
        ready++;
        made.ready = true;
        for (const f of made.waiting) f();
        made.waiting.clear();
      },
      // Asking again tries again.
      () => images.delete(src),
    );
  }
  if (e.ready) return e.img;
  e.waiting.add(done);
  return null;
}
