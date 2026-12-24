// Backgammon's game frame: ADR 0005's stack, with one model (model.ts) and one painting (art.ts) for the PixiJS stage and
// the Compatibility renderer.
import { mount, painted, play } from '@boardgamecommons/presentation';
import { art } from './art.ts';
import { useShown } from './checkers.ts';
import { describeEvent, sayEvent } from './events.ts';
import { model } from './model.ts';
import { touch } from './touch.ts';

mount({
  model,
  ...painted(art),
  board: 'Backgammon board',
  touch,
  useExtra: useShown,
  describeEvent,
  sayEvent,
  story: async (frame) => (await import('./story.ts')).story(frame),
  onFrame(next, prev) {
    if (prev && next.frame.seq > prev.frame.seq && next.frame.log.at(-1)?.events.some((e) => e.type === 'moved')) play(next.frame.seq % 5);
  },
});
