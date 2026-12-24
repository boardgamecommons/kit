// Dominoes' game frame: ADR 0005's stack, with one model (model.ts) and one painting (art.ts) for both renderers.
import { mount, painted, play, recorded } from '@boardgamecommons/presentation';
import type { View } from '../src/index.ts';
import { art } from './art.ts';
import { describeEvent, sayEvent } from './events.ts';
import { model } from './model.ts';
import { touch } from './touch.ts';

const viewOf = (frame: { view: unknown }) => frame.view as View;

recorded('tile', () => import('@boardgamecommons/presentation/recorded/tiles'));
mount({
  model,
  ...painted(art),
  touch,
  board: 'Dominoes table',
  // Everyone goes on to the next hand at the same time.
  decision: (frame) => (viewOf(frame).phase === 'count' ? `count ${viewOf(frame).handNo}` : undefined),
  describeEvent,
  sayEvent,
  story: async (frame) => (await import('./story.ts')).story(frame),
  onFrame(next, prev) {
    if (prev && viewOf(next.frame).line.tiles.length > viewOf(prev.frame).line.tiles.length) play(1 + (viewOf(next.frame).line.tiles.length % 5));
  },
});
