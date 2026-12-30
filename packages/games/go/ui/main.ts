// Go's game frame: ADR 0005's stack, with one model (model.ts) and one painting (art.ts) for the PixiJS stage and
// the Compatibility renderer.
import { mount, painted, useReach } from '@boardgamecommons/presentation';
import { art } from './art.ts';
import { describeEvent } from './events.ts';
import { model } from './model.ts';
import { touch } from './touch.ts';

mount({
  model,
  ...painted(art),
  board: 'Go board',
  useExtra: useReach,
  touch,
  describeEvent,
  story: async (frame) => (await import('./story.ts')).story(frame),
});
