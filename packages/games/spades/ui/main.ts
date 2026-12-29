// Spades' game frame: ADR 0005's stack, with one model (model.ts) and one painting (art.ts) for both renderers.
import { mount, painted, recorded, useTrickHold } from '@boardgamecommons/presentation';
import { art } from './art.ts';
import { describeEvent, sayEvent } from './events.ts';
import { Hud } from './hud.tsx';
import { model } from './model.ts';
import { touch } from './touch.ts';

recorded('card', () => import('@boardgamecommons/presentation/recorded/cards'));

mount({
  model,
  useExtra: useTrickHold,
  ...painted(art),
  touch,
  Hud,
  board: 'Spades table',
  describeEvent,
  sayEvent,
  story: async (frame) => (await import('./story.ts')).story(frame),
});
