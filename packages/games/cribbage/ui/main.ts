// Cribbage's game frame: ADR 0005's stack, with one model (model.ts) and one painting (art.ts) for both renderers.
import { mount, painted, play } from '@boardgamecommons/presentation';
import type { View } from '../src/index.ts';
import { art } from './art.ts';
import { useCounting } from './counting.ts';
import { describeEvent, sayEvent } from './events.ts';
import { model } from './model.ts';
import { touch } from './touch.ts';

const viewOf = (frame: { view: unknown }) => frame.view as View;

mount({
  model,
  useExtra: useCounting,
  ...painted(art),
  touch,
  board: 'Cribbage table',
  // Everyone throws to the crib, answers a claim and goes on at the same time.
  decision(frame) {
    const v = viewOf(frame);
    return v.phase === 'play' || v.phase === 'claim' ? undefined : `${v.phase} ${v.dealNo} ${v.counts.length}`;
  },
  describeEvent,
  sayEvent,
  story: async (frame) => (await import('./story.ts')).story(frame),
  onFrame(next, prev) {
    // Each card played towards 31 ticks a little higher.
    if (prev && viewOf(next.frame).pile.length > viewOf(prev.frame).pile.length) play(Math.max(1, viewOf(next.frame).pile.length - viewOf(next.frame).from));
  },
});
