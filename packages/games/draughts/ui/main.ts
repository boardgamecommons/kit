// Draughts' game frame: ADR 0005's stack, with one model (model.ts) and one painting (art.ts) for the PixiJS stage and
// the Compatibility renderer.
import { mount, painted, recorded } from '@boardgamecommons/presentation';
import { art } from './art.ts';
import { describeEvent, sayEvent } from './events.ts';
import { useHops } from './hops.ts';
import { model } from './model.ts';
import { touch } from './touch.ts';

recorded('wood', () => import('@boardgamecommons/presentation/recorded/wood'));

mount({
  model,
  ...painted(art),
  board: 'Draughts board',
  useExtra: useHops,
  touch,
  describeEvent,
  sayEvent,
  story: async (frame) => (await import('./story.ts')).story(frame),
});
