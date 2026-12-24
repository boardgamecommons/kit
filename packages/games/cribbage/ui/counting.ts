// The pause between one score and the next, so that a hand is counted out on the table as a player would say it.
import type { ToGame } from '@boardgamecommons/core';
import { useEffect, useRef, useState } from 'react';
import type { View } from '../src/index.ts';

/** Which hand is being counted out, and how many of its scores have been said. */
export type Counting = { dealNo: number; index: number; steps: number };

/** What comes after `now`, or null once every hand has been counted out. */
export function after(now: Counting, counts: readonly { steps: readonly unknown[] }[]): Counting | null {
  if (now.steps < counts[now.index].steps.length) return { ...now, steps: now.steps + 1 };
  return now.index + 1 < counts.length ? { ...now, index: now.index + 1, steps: 0 } : null;
}

/** For `useExtra`. Hands that were already counted when the table opened are not counted out again, and with animations off the whole
 * count shows at once. */
export function useCounting(msg: ToGame): Counting | null {
  const v = msg.frame.view as unknown as View;
  const [now, setNow] = useState<Counting | null>(null);
  const seen = useRef<{ dealNo: number; counts: number } | null>(null);
  const counts = v.counts.length;
  const motion = document.documentElement.dataset.motion;

  useEffect(() => {
    const was = seen.current;
    seen.current = { dealNo: v.dealNo, counts };
    if (!was || !counts || motion === 'off') return setNow(null);
    const from = was.dealNo === v.dealNo ? was.counts : 0;
    if (counts > from) setNow((n) => n ?? { dealNo: v.dealNo, index: from, steps: 0 });
  }, [v.dealNo, counts]);

  const live = now && now.dealNo === v.dealNo && now.index < counts ? now : null;
  useEffect(() => {
    if (!live) return;
    const hand = v.counts[live.index];
    const last = live.steps === hand.steps.length;
    const wait = setTimeout(() => setNow(after(live, v.counts)), (last ? 1300 : 750) / (motion === '2x' ? 2 : 1));
    return () => clearTimeout(wait);
  }, [live?.dealNo, live?.index, live?.steps]);
  return live;
}
