// The last trick, there for a screen reader to find: on the table it has already been gathered in.
import type { ToGame } from '@boardgamecommons/core';
import { lastTrickWords, type BridgeScene } from './model.ts';

export function Hud({ scene, msg }: { scene: BridgeScene; msg: ToGame }) {
  const words = lastTrickWords(msg.frame);
  return words && <p className="said" data-testid="last-trick" data-trick-hold={scene.holding ? 'true' : undefined}>{words}</p>;
}
