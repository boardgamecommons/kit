// The last trick, said aloud: on the table it has already been gathered in.
import type { ToGame } from '@boardgamecommons/core';
import { lastTrickWords, type HeartsScene } from './model.ts';

export function Hud({ scene, msg }: { scene: HeartsScene; msg: ToGame }) {
  const words = lastTrickWords(msg.frame);
  return words && <p className="said" role="status" data-testid="last-trick" data-trick-hold={scene.holding ? 'true' : undefined}>{words}</p>;
}
