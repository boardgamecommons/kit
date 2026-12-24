// Reversi's game frame: ADR 0005's stack, with one model (model.ts) and one painting (art.ts) for the PixiJS stage and
// the Compatibility renderer.
import { mount, painted, play } from '@boardgamecommons/presentation';
import type { State } from '../src/index.ts';
import { art } from './art.ts';
import { describeEvent } from './events.ts';
import { model } from './model.ts';
import { touch } from './touch.ts';

mount({
  model,
  ...painted(art),
  board: 'Reversi board',
  touch,
  describeEvent,
  story: async (frame) => (await import('./story.ts')).story(frame),
  onFrame(next, prev) {
    const [now, then] = [next, prev].map((m) => m && (m.frame.view as unknown as State));
    if (now && then && now.ply > then.ply) play(now.ply % 5);
  },
});
