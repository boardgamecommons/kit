// Terraces' game frame: ADR 0005's stack, with one model (model.ts) for the PixiJS stage, the Compatibility
// renderer and the accessibility mirror.
import { mount } from '@boardgamecommons/presentation';
import { play } from '@boardgamecommons/presentation';
import { Compat } from './compat.tsx';
import { describeEvent } from './events.ts';
import { Hud, Tray } from './hud.tsx';
import { model } from './model.ts';

const score = (v: unknown, seat: string | null) => (seat ? ((v as { scores: Record<string, number> }).scores[seat] ?? 0) : 0);

mount({
  model,
  stage: () => import('./draw.ts'),
  Compat,
  Hud,
  Tray,
  board: 'Garden terrace 6 by 6 board',
  describeEvent,
  onFrame(next, prev) {
    if (!prev) return;
    const gained = score(next.frame.view, next.frame.seat) - score(prev.frame.view, prev.frame.seat);
    // A bigger bed rings higher.
    if (gained > 0) play(gained);
  },
});
