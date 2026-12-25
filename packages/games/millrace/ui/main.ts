// Millrace's game frame: ADR 0005's stack, with one model (model.ts) and one painting (art.ts) for the PixiJS stage and the
// Compatibility renderer.
import { mount, painted, play, recorded, useShown, type Shown } from '@boardgamecommons/presentation';
import type { View } from '../src/index.ts';
import { due } from '../src/valley.ts';
import { art } from './art.ts';
import { describeEvent } from './events.ts';
import { model, steps } from './model.ts';
import { touch } from './touch.ts';

recorded('card', () => import('@boardgamecommons/presentation/recorded/cards'));

mount({
  model: (msg, narrow, local, extra) => {
    const shown = extra as Shown | undefined;
    return model(shown?.msg ?? msg, narrow, local, shown);
  },
  useExtra: (msg) => useShown(msg, steps),
  ...painted(art),
  board: 'Millrace valley',
  touch,
  // Everyone lays at once, so another player's card leaves yours in hand.
  decision({ view, seat }) {
    const v = view as unknown as View;
    return seat === null ? undefined : `${v.round}:${due(v, seat)}`;
  },
  describeEvent,
  story: async (frame) => (await import('./story.ts')).story(frame),
  onFrame(next, prev) {
    const [a, b] = [next, prev].map((m) => (m ? (m.frame.view as unknown as View) : null));
    if (b && a!.last && a!.last.round !== b.last?.round && a!.last.filled.length) play(a!.last.filled.length * 2);
  },
});
