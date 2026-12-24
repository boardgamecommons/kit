// The partners fixture, except a new code goes to the seat beside the player instead of the one across, so a rival reads it
// in their log. No view shows it, and the game declares every secret, so only the declared audience gives it away.
import type { Game } from '@boardgamecommons/core';
import partners from '../../partners/src/index.ts';

const game: Game = {
  ...(partners as unknown as Game),
  id: 'leaky-partners',
  name: 'Leaky partners fixture',
  applyMove(state, seat, move, rng) {
    const res = (partners as unknown as Game).applyMove(state, seat, move, rng);
    if (!res.ok) return res;
    const { seats } = state as unknown as { seats: string[] };
    const beside = seats[(seats.indexOf(seat) + 1) % seats.length];
    return { ...res, events: res.events.map((e) => (e.type === 'code' ? { ...e, visibleTo: [seat, beside] } : e)) };
  },
};

export default game;
