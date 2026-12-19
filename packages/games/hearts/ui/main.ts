// Hearts' game frame: ADR 0005's stack, with one model (model.ts) for the PixiJS stage, the Compatibility
// renderer and the accessibility mirror.
import { mount } from '@boardgamecommons/presentation';
import { play } from '@boardgamecommons/presentation';
import { Compat } from './compat.tsx';
import { describeEvent } from './events.ts';
import { Hud } from './hud.tsx';
import { model } from './model.ts';

const played = (v: unknown) => (v as { trick: unknown[] }).trick.length;

mount({
  model,
  stage: () => import('./draw.ts'),
  Compat,
  Hud,
  board: 'Hearts table',
  describeEvent,
  onFrame(next, prev) {
    // Each card that lands on the trick ticks a little higher.
    if (prev && played(next.frame.view) > played(prev.frame.view)) play(played(next.frame.view));
  },
});
