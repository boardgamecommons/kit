// Shows another player's chain of jumps one at a time: the man lands on each square in turn, and what it jumped leaves the board as it goes.
// Your own chain you have just made by hand, so it is not shown again.
import type { ToGame } from '@boardgamecommons/core';
import { feel, motionOff, motionSpeed } from '@boardgamecommons/presentation';
import { useEffect, useRef, useState } from 'react';

const HOP = 430;

/** How many squares the move that led to this frame landed on, when somebody else made it. */
export function landings({ log, seq, seat }: ToGame['frame']): number {
  const entry = log.find((e) => e.seq === seq);
  const moved = entry?.events.find((e) => e.type === 'moved');
  return moved && moved.seat !== seat ? (moved.path as number[]).length - 1 : 0;
}

/** Which of its squares the man stands on now, from 1, or 0 once it has arrived. */
export function useHops({ frame }: ToGame): number {
  const [, again] = useState(0);
  const now = useRef({ seq: -1, hop: 0, last: 0 }).current;
  if (now.seq !== frame.seq) {
    const last = now.seq >= 0 && frame.seq === now.seq + 1 && !motionOff() ? landings(frame) : 0;
    Object.assign(now, { seq: frame.seq, hop: last > 1 ? 1 : 0, last });
  }
  useEffect(() => {
    if (!now.hop) return;
    const next = setTimeout(() => {
      feel('land', 'wood');
      now.hop = now.hop + 1 < now.last ? now.hop + 1 : 0;
      again((n) => n + 1);
    }, HOP / motionSpeed());
    return () => clearTimeout(next);
  }, [frame.seq, now.hop]);
  return now.hop;
}
