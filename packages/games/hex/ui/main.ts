// Hex's game frame: ADR 0005's stack, with one model (model.ts) for the PixiJS stage, the Compatibility renderer
// and the accessibility mirror.
import { mount } from '@boardgamecommons/presentation';
import { play } from '@boardgamecommons/presentation';
import { Compat } from './compat.tsx';
import { describeEvent } from './events.ts';
import { Hud, Tray } from './hud.tsx';
import { model } from './model.ts';

const stones = (v: unknown) => (v as { board: { cells: (string | null)[] } }).board.cells.filter(Boolean).length;

mount({
  model,
  stage: () => import('./draw.ts'),
  Compat,
  Hud,
  Tray,
  board: 'Hex 11 by 11 board',
  describeEvent,
  onFrame(next, prev) {
    if (prev && stones(next.frame.view) > stones(prev.frame.view)) play(stones(next.frame.view) % 5);
  },
});
