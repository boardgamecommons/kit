// Shogi's game frame: ADR 0005's stack, with one model (model.ts) and one painting (art.ts) for the PixiJS stage and
// the Compatibility renderer.
import { mount, painted, play, recorded, useReach } from '@boardgamecommons/presentation';
import type { View } from '../src/index.ts';
import { art } from './art.ts';
import { describeEvent, sayEvent } from './events.ts';
import { model } from './model.ts';
import { touch } from './touch.ts';

recorded('wood', () => import('@boardgamecommons/presentation/recorded/wood'));

mount({
  model,
  ...painted(art),
  board: 'Shogi board',
  touch,
  useExtra: useReach,
  describeEvent,
  sayEvent,
  story: async (frame) => (await import('./story.ts')).story(frame),
  onFrame(next, prev) {
    const [now, then] = [next, prev].map((m) => m && (m.frame.view as unknown as View));
    if (now && then && now.ply > then.ply) play(now.ply % 5);
  },
});
