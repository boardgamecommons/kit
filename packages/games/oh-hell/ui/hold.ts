// The pause after a trick, and the longer one after a hand. The next hand is dealt with the last card, so without it nobody would see who
// took the last trick, or who was right.
import type { ToGame } from '@boardgamecommons/core';
import { useEffect, useState } from 'react';
import type { View } from '../src/index.ts';

export type Hold = 'trick' | 'hand' | null;

export function useHold(msg: ToGame): Hold {
  const { handNo, tricksDone, phase } = msg.frame.view as unknown as View;
  const over = phase === 'over';
  const [was, setWas] = useState({ handNo, tricksDone, over });
  const [hold, setHold] = useState<{ kind: Hold } | null>(null);
  // Set while drawing, so the new hand never shows for a moment first.
  if (was.handNo !== handNo || was.tricksDone !== tricksDone || was.over !== over) {
    setWas({ handNo, tricksDone, over });
    const hand = handNo === was.handNo + 1 || (over && !was.over);
    const trick = handNo === was.handNo && tricksDone > was.tricksDone && document.documentElement.dataset.motion !== 'off';
    setHold(hand ? { kind: 'hand' } : trick ? { kind: 'trick' } : null);
  }
  useEffect(() => {
    if (!hold) return;
    const quick = document.documentElement.dataset.motion === '2x' ? 0.5 : 1;
    const timer = setTimeout(() => setHold(null), (hold.kind === 'hand' ? 2600 : 1200) * quick);
    return () => clearTimeout(timer);
  }, [hold]);
  return msg.pending === null ? (hold?.kind ?? null) : null;
}
