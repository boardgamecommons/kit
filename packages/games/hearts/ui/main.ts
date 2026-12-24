// Hearts' game frame: ADR 0005's stack, with one model (model.ts) and one painting (art.ts) for the PixiJS stage
// and the Compatibility renderer.
import type { ToGame } from '@boardgamecommons/core';
import { mount, painted, play } from '@boardgamecommons/presentation';
import { useEffect, useRef, useState } from 'react';
import { art } from './art.ts';
import { describeEvent, sayEvent } from './events.ts';
import { Hud } from './hud.tsx';
import { model, type LastTrick } from './model.ts';
import { touch } from './touch.ts';

type HeartsView = { handNo: number; phase: string; tricksDone: number; trick: unknown[]; lastTrick: LastTrick | null };
const played = (v: unknown) => (v as HeartsView).trick.length;

function useTrickHold(msg: ToGame): boolean {
  const v = msg.frame.view as unknown as HeartsView;
  const [holding, setHolding] = useState(false);
  const prev = useRef<{ handNo: number; tricksDone: number } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const clear = () => {
      if (timer.current !== null) {
        clearTimeout(timer.current);
        timer.current = null;
      }
    };
    const p = prev.current;
    prev.current = { handNo: v.handNo, tricksDone: v.tricksDone };
    if (msg.pending !== null || v.phase !== 'play' || !v.lastTrick) {
      clear();
      setHolding(false);
      return;
    }
    if (p && p.handNo === v.handNo && v.tricksDone > p.tricksDone) {
      const motion = document.documentElement.dataset.motion;
      if (motion === 'off') {
        clear();
        setHolding(false);
        return;
      }
      clear();
      setHolding(true);
      timer.current = setTimeout(() => {
        timer.current = null;
        setHolding(false);
      }, motion === '2x' ? 600 : 1200);
    }
    return clear;
  }, [v.handNo, v.tricksDone, v.phase, v.lastTrick, msg.pending]);

  return holding;
}

mount({
  model,
  useExtra: useTrickHold,
  ...painted(art),
  touch,
  Hud,
  board: 'Hearts table',
  // Everyone passes at once.
  decision(frame) {
    const v = frame.view as unknown as HeartsView;
    return v.phase === 'pass' ? `pass ${v.handNo}` : undefined;
  },
  describeEvent,
  sayEvent,
  story: async (frame) => (await import('./story.ts')).story(frame),
  onFrame(next, prev) {
    // Each card that lands on the trick ticks a little higher.
    if (prev && played(next.frame.view) > played(prev.frame.view)) play(played(next.frame.view));
  },
});
