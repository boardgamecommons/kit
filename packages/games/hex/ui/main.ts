// Hex's game frame: ADR 0005's stack, with one model (model.ts) and one painting (art.ts) for the PixiJS stage and
// the Compatibility renderer.
import { mount, painted, play } from '@boardgamecommons/presentation';
import { art } from './art.ts';
import { describeEvent } from './events.ts';
import { model } from './model.ts';

const stones = (v: unknown) => (v as { board: { cells: (string | null)[] } }).board.cells.filter(Boolean).length;

mount({
  model,
  ...painted(art),
  board: 'Hex 11 by 11 board',
  describeEvent,
  onFrame(next, prev) {
    if (prev && stones(next.frame.view) > stones(prev.frame.view)) play(stones(next.frame.view) % 5);
  },
});
