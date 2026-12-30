import { token } from '../scene.ts';

export function handColour(i: number): string {
  const seat = token(`--bgc-seat-${i}`);
  return /^#[0-9a-f]{6}$/i.test(seat) ? seat : '#7fb0ec';
}
