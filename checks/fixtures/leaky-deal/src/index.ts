// Hearts, except the move that ends a hand logs every seat's new hand to everyone. Each of those cards was
// played in the hand before, so a check that only scans tokens hidden both before and after the move misses it.
import type { Game, GameEvent } from '@boardgamecommons/core';
import hearts from '../../../../packages/games/hearts/src/index.ts';

const game: Game = {
  ...(hearts as unknown as Game),
  id: 'leaky-deal',
  name: 'Leaky deal fixture',
  applyMove(st, seat, move, rng) {
    const res = (hearts as unknown as Game).applyMove(st, seat, move, rng);
    if (!res.ok || !res.events.some((e) => e.type === 'hearts.deal')) return res;
    const zones = (res.state as any).zones as Record<string, string[]>;
    const leak: GameEvent = { type: 'debug.hands', hands: Object.fromEntries(Object.entries(zones).filter(([z]) => z.startsWith('hand:'))) };
    return { ...res, events: [...res.events, leak] };
  },
};

export default game;
