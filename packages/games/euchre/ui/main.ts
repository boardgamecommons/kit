// Euchre's game frame: ADR 0005's stack, with one model (model.ts) and one painting (art.ts) for both renderers.
import { mount, painted, play } from '@boardgamecommons/presentation';
import { art } from './art.ts';
import { describeEvent, sayEvent } from './events.ts';
import { useLastTrick } from './hold.ts';
import { Hud } from './hud.tsx';
import { model } from './model.ts';
import { touch } from './touch.ts';

const played = (v: unknown) => (v as { trick: unknown[] }).trick.length;

mount({
  model,
  useExtra: useLastTrick,
  ...painted(art),
  touch,
  Hud,
  board: 'Euchre table',
  describeEvent,
  sayEvent,
  story: async (frame) => (await import('./story.ts')).story(frame),
  onFrame(next, prev) {
    // Each card that lands on the trick ticks a little higher.
    if (prev && played(next.frame.view) > played(prev.frame.view)) play(played(next.frame.view));
  },
});
