// Hex's game frame: ADR 0005's stack, with one model (model.ts) and one painting (art.ts) for the PixiJS stage and
// the Compatibility renderer.
import { mount, painted, play } from '@boardgamecommons/presentation';
import { art } from './art.ts';
import { describeEvent } from './events.ts';
import { model } from './model.ts';
import { touch } from './touch.ts';

const stones = (v: unknown) => (v as { board: { cells: (string | null)[] } }).board.cells.filter(Boolean).length;

mount({
  model,
  ...painted(art),
  touch,
  board: 'Hex board',
  describeEvent,
  story: async (frame) => (await import('./story.ts')).story(frame),
  onFrame(next, prev) {
    if (prev && stones(next.frame.view) > stones(prev.frame.view)) play(stones(next.frame.view) % 5);
  },
});
