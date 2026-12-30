import type { Settings } from '@boardgamecommons/core';

export const speeds = [0.5, 1, 1.5, 2, 'instant'] as const;
type Speed = typeof speeds[number];
export type PlayerSettings = Settings & {
  animationSpeed?: Speed;
  viewerMode?: 'tactile' | 'minimal' | 'compat';
  colorBlind?: 'off' | 'deutan' | 'tritan';
  reducedMotion?: boolean;
  skipOpponentReplays?: boolean;
};

// Older games and the Platform share these three values in bgc:settings.
export const motionOf = (speed: Speed) => speed === 'instant' ? 'off' : speed > 1 ? '2x' : '1x';

export function preferences(s: PlayerSettings) {
  const reducedMotion = s.reducedMotion === true;
  const speed = s.animationSpeed;
  const animationSpeed = speed !== undefined && speeds.includes(speed) && (reducedMotion || motionOf(speed) === s.motion)
    ? speed : s.motion === '2x' ? 2 : s.motion === 'off' && !reducedMotion ? 'instant' : 1;
  const viewerMode = s.graphics === 'compatibility' ? 'compat' : s.viewerMode === 'minimal' ? 'minimal' : 'tactile';
  return {
    animationSpeed, viewerMode, reducedMotion, sound: !s.muted,
    colorBlind: s.colorBlind === 'deutan' || s.colorBlind === 'tritan' ? s.colorBlind : 'off',
    skipOpponentReplays: s.skipOpponentReplays === true,
  } as const;
}

export const motionToken = (speed: Speed) => speed === 'instant' ? 'off' : `${speed}x` as const;

export function displaySettings(s: PlayerSettings, deviceReduced: boolean) {
  const p = preferences(s);
  const reducedMotion = deviceReduced || p.reducedMotion;
  return {
    ...s, ...p, reducedMotion,
    motion: reducedMotion ? 'off' : motionOf(p.animationSpeed),
    graphics: p.viewerMode === 'minimal' ? 'compatibility' : s.graphics ?? 'auto',
  } as const;
}
