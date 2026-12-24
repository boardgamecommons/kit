// Crokinole's game frame: ADR 0005's stack, with one model (model.ts) and one painting (art.ts) for the PixiJS stage and the Compatibility
// renderer, and the flicking layer (aim.tsx) over both.
import { feel, motionOff, mount, painted, useShown, type Shown } from '@boardgamecommons/presentation';
import type { State } from '../src/index.ts';
import { Over } from './aim.tsx';
import { art } from './art.ts';
import { describeEvent } from './events.ts';
import { hitsOf, model, steps } from './model.ts';
import { touch } from './touch.ts';

mount({
  model: (msg, narrow, local, extra) => {
    const shown = extra as Shown | undefined;
    return model(shown?.msg ?? msg, narrow, local, shown);
  },
  useExtra: (msg) => useShown(msg, steps),
  ...painted(art),
  Over,
  board: 'Crokinole board',
  touch,
  describeEvent,
  story: async (frame) => (await import('./story.ts')).story(frame),
  onFrame(next, prev) {
    // With motion off nothing slides, so the move is heard at once.
    if (!prev || !motionOff() || next.frame.seq !== prev.frame.seq + 1) return;
    const hits = hitsOf(next.frame.view as unknown as State);
    feel(hits.some((h) => h.kind === 'hole') ? 'sink' : hits.some((h) => h.kind === 'disc') ? 'clack' : 'land', 'stone');
  },
});
