// Chinese Chess's game frame: ADR 0005's stack, with one model (model.ts) and one painting (art.ts) for the PixiJS stage and
// the Compatibility renderer.
import { mount, painted, play, recorded, useReach } from '@boardgamecommons/presentation';
import { useMemo } from 'react';
import type { View } from '../src/index.ts';
import { art } from './art.ts';
import { describeEvent, sayEvent } from './events.ts';
import { model, type Room } from './model.ts';
import { touch } from './touch.ts';

recorded('wood', () => import('@boardgamecommons/presentation/recorded/wood'));

/** The same Room until something changes, so the table is not laid out again. */
function useRoom(): Room {
  const reach = useReach();
  const text = Math.max(1, parseFloat(getComputedStyle(document.documentElement).fontSize) / 16);
  return useMemo(() => ({ reach, text }), [reach, text]);
}

mount({
  model,
  ...painted(art),
  board: 'Chinese Chess board',
  touch,
  useExtra: useRoom,
  describeEvent,
  sayEvent,
  story: async (frame) => (await import('./story.ts')).story(frame),
  onFrame(next, prev) {
    const [now, then] = [next, prev].map((m) => m && (m.frame.view as unknown as View));
    if (now && then && now.ply > then.ply) play(now.ply % 5);
  },
});
