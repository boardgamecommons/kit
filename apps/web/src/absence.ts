// Who has left their page, as the room says it. A reload or a glance at a message is over in a moment, so an absence shows only once it has
// lasted one, and ends at once.
import type { Absence, SeatId } from '@boardgamecommons/core';
import { useEffect, useState } from 'react';

export type Absent = Record<SeatId, Absence>;
export const ABSENCE_MS = 3000;
export const ABSENCE_WORDS: Record<Absence, string> = { away: 'Away', offline: 'Offline' };

/** What to show now: everyone absent at the last look who still is, as they are now. */
export const stillAbsent = (shown: Absent, now: Absent): Absent => Object.fromEntries(Object.entries(now).filter(([seat]) => seat in shown));

export function useAbsence(now: Absent): Absent {
  const [shown, setShown] = useState<Absent>({});
  // One clock for each seat, so somebody else coming or going never starts it again.
  const absent = Object.keys(now).sort().join(' ');
  const [since] = useState(() => new Map<SeatId, number>());
  useEffect(() => {
    for (const seat of since.keys()) if (!(seat in now)) since.delete(seat);
    for (const seat of Object.keys(now)) if (!since.has(seat)) since.set(seat, performance.now());
    let timer: ReturnType<typeof setTimeout>;
    const look = () => {
      const t = performance.now();
      setShown(Object.fromEntries(Object.entries(now).filter(([seat]) => t - since.get(seat)! >= ABSENCE_MS)));
      const next = Math.min(...[...since.values()].map((at) => at + ABSENCE_MS - t).filter((ms) => ms > 0));
      if (next < Infinity) timer = setTimeout(look, next + 1);
    };
    look();
    return () => clearTimeout(timer);
  }, [absent]);
  return stillAbsent(shown, now);
}
