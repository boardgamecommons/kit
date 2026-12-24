// Loaded Words' game frame: ADR 0005's stack, with one model (model.ts) and one painting (art.ts) for the PixiJS stage and the
// Compatibility renderer.
import { mount, painted, play } from '@boardgamecommons/presentation';
import type { View } from '../src/index.ts';
import { art } from './art.ts';
import { describeEvent } from './events.ts';
import { model } from './model.ts';
import { touch } from './touch.ts';

mount({
  model,
  ...painted(art),
  board: 'Loaded Words table',
  touch,
  // Both teams choose at once, so the other team's move leaves yours in hand.
  decision(frame) {
    const v = frame.view as unknown as View;
    return `${v.round}:${v.phase}`;
  },
  describeEvent,
  story: async (frame) => (await import('./story.ts')).story(frame),
  onFrame(next, prev) {
    if (prev && next.frame.seq > prev.frame.seq) play((next.frame.view as unknown as View).round % 5);
  },
});
