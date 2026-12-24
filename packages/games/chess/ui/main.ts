// Chess's game frame: ADR 0005's stack, with one model (model.ts) and one painting (art.ts) for the PixiJS stage and
// the Compatibility renderer.
import { mount, painted, play, recorded, useReach } from '@boardgamecommons/presentation';
import type { View } from '../src/index.ts';
import { art } from './art.ts';
import { describeEvent, sayEvent } from './events.ts';
import { model, type Room } from './model.ts';
import { touch } from './touch.ts';

recorded('wood', () => import('@boardgamecommons/presentation/recorded/wood'));

const rooms = new Map<string, Room>();
/** The same Room each time nothing has changed, so the table is not laid out again. */
function useRoom(): Room {
  const reach = useReach();
  const short = reach !== null && reach.h < 500;
  const text = Math.max(1, parseFloat(getComputedStyle(document.documentElement).fontSize) / 16);
  const key = `${short}:${text}`;
  if (!rooms.has(key)) rooms.set(key, { short, text });
  return rooms.get(key)!;
}

mount({
  model,
  ...painted(art),
  board: 'Chess board',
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
