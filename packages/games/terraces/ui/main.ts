// Terraces' game frame: ADR 0005's stack, with one model (model.ts) and one painting (art.ts) for the
// PixiJS stage and the Compatibility renderer.
import { mount, painted, play } from '@boardgamecommons/presentation';
import { art } from './art.ts';
import { describeEvent } from './events.ts';
import { model } from './model.ts';
import { touch } from './touch.ts';

const score = (v: unknown, seat: string | null) => (seat ? ((v as { scores: Record<string, number> }).scores[seat] ?? 0) : 0);

mount({
  model,
  ...painted(art),
  touch,
  board: 'Garden terrace board',
  describeEvent,
  story: async (frame) => (await import('./story.ts')).story(frame),
  onFrame(next, prev) {
    if (!prev) return;
    const gained = score(next.frame.view, next.frame.seat) - score(prev.frame.view, prev.frame.seat);
    // A bigger bed rings higher.
    if (gained > 0) play(gained);
  },
});
