// The player's motion setting, read off the page.
export const motionOff = (): boolean => document.documentElement.dataset.motion === 'off' || matchMedia('(prefers-reduced-motion: reduce)').matches;
export const motionSpeed = (): number => (document.documentElement.dataset.motion === '2x' ? 2 : 1);
