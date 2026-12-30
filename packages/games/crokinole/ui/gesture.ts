import { POWER } from '../src/index.ts';

/** A pull in CSS px: shorter than `least` flicks nothing, and `most` is full strength. The first part of it is the finest. */
export const PULL = { least: 16, most: 210, curve: 1.6 };
export function strengthOf(px: number, most: number) {
  if (px < PULL.least) return 0;
  const t = Math.min(1, (px - PULL.least) / (most - PULL.least));
  // With little room below the disc, reserve half the pull for the first quarter of the rail.
  const short = t <= 0.5 ? t / 2 : 1.5 * t - 0.5;
  const fraction = short + (t ** PULL.curve - short) * Math.min(1, Math.max(0, (most - 72) / 80));
  return Math.max(1, Math.round(POWER * fraction));
}

type Sample = { clientX: number; clientY: number; timeStamp: number };

/** Fit a straight line to the last 75 ms in CSS pixels. A stationary lift has
 * no new direction and mustn't dilute the last moving samples. */
export function swipe(first: Sample, diameter: number) {
  const samples = [first];
  return (event: Sample) => {
    const last = samples.at(-1)!;
    if (event.timeStamp < last.timeStamp) return;
    if (event.clientX !== last.clientX || event.clientY !== last.clientY) {
      if (event.timeStamp === last.timeStamp) samples.pop();
      samples.push(event);
    }
    while (samples.length > 1 && samples.at(-1)!.timeStamp - samples[0].timeStamp > 75) samples.shift();
    if (samples.length < 3 || event.timeStamp - samples.at(-1)!.timeStamp > 45) return;
    const dx = event.clientX - first.clientX, dy = event.clientY - first.clientY;
    if (Math.hypot(dx, dy) < 24 || samples.at(-1)!.timeStamp - samples[0].timeStamp < 12) return;
    // After a pause, a few pixels of fingertip roll on lift cannot restart the shot.
    if (Math.hypot(event.clientX - samples[0].clientX, event.clientY - samples[0].clientY) < 8) return;
    const mean = samples.reduce((sum, p) => sum + p.timeStamp, 0) / samples.length;
    let x = 0, y = 0, variance = 0;
    for (const p of samples) {
      const dt = p.timeStamp - mean;
      x += dt * (p.clientX - first.clientX);
      y += dt * (p.clientY - first.clientY);
      variance += dt * dt;
    }
    const speed = Math.hypot(x, y) * 1000 / (variance * diameter);
    if (speed < 0.45 || dx * x + dy * y <= 0) return;
    return { x, y, power: Math.min(POWER, Math.round((speed - 0.4) * 20)) };
  };
}
