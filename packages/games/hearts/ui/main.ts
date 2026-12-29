// Hearts' game frame: ADR 0005's stack, with one model (model.ts) and one painting (art.ts) for the PixiJS stage
// and the Compatibility renderer.
import { mount, painted, recorded, useTrickHold } from '@boardgamecommons/presentation';
import { art } from './art.ts';
import { describeEvent, sayEvent } from './events.ts';
import { Hud } from './hud.tsx';
import { model } from './model.ts';
import { touch } from './touch.ts';

type HeartsView = { handNo: number; phase: string; trick: unknown[] };

recorded('card', () => import('@boardgamecommons/presentation/recorded/cards'));

mount({
  model,
  useExtra: useTrickHold,
  ...painted(art),
  touch,
  Hud,
  board: 'Hearts table',
  // Everyone passes at once.
  decision(frame) {
    const v = frame.view as unknown as HeartsView;
    return v.phase === 'pass' ? `pass ${v.handNo}` : undefined;
  },
  describeEvent,
  sayEvent,
  story: async (frame) => (await import('./story.ts')).story(frame),
});
