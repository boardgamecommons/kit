// The player's motion setting, read off the page, and how fast a game asks to be shown.

/** How fast a table moves. `instant` shows every piece where it belongs. */
export type AnimationSpeed = 1 | 1.5 | 2 | 'instant';
let pace: AnimationSpeed = 1;

/** For a game that sets its own speed, such as a replay. The player's setting still counts: whichever is faster wins, and no motion stays none. */
export function setAnimationSpeed(speed: AnimationSpeed): void {
  pace = speed;
  // The renderers read the speed again, as they do when the player changes a setting.
  window.dispatchEvent(new CustomEvent('bgc:settings'));
}

/** Motion is off by choice: the player's Instant, or the game's. A player who asks the system for less motion still wants time to see a trick. */
export const instant = (): boolean => pace === 'instant' || document.documentElement.dataset.motion === 'off';
export const motionOff = (): boolean => instant() || matchMedia('(prefers-reduced-motion: reduce)').matches;
export const motionSpeed = (): number => Math.max(Number.parseFloat(document.documentElement.dataset.motion ?? '') || 1, pace === 'instant' ? 1 : pace);

const SKIP = 'bgc:skip';
/** Finishes whatever is still moving, and any pause to look at it: for a player who has seen enough of the bots' cards. */
export const skipMotion = (): boolean => window.dispatchEvent(new Event(SKIP));
export function onSkip(f: () => void): () => void {
  window.addEventListener(SKIP, f);
  return () => window.removeEventListener(SKIP, f);
}

const REFUSED = 'bgc:refused';
/** Shakes a piece's head: it may not be played now. */
export const refuse = (id: string): boolean => window.dispatchEvent(new CustomEvent<string>(REFUSED, { detail: id }));
export function onRefused(f: (id: string) => void): () => void {
  const hear = (e: Event) => f((e as CustomEvent<string>).detail);
  window.addEventListener(REFUSED, hear);
  return () => window.removeEventListener(REFUSED, hear);
}
