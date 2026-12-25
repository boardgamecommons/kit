import { STRAINS } from './score.ts';
import type { Four, Shape } from './system.ts';

const RANKS = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
/** A hand as the bidding sees it. */
export function shapeOf(cards: readonly string[]): Shape {
  const len: Four = [0, 0, 0, 0];
  const tops: Four = [0, 0, 0, 0];
  const best = [0, 0, 0, 0];
  let [hcp, aces] = [0, 0];
  for (const c of cards) {
    const s = (STRAINS as readonly string[]).indexOf(c.slice(-1));
    const points = Math.max(0, RANKS.indexOf(c.slice(0, -1)) - 8);
    len[s]++;
    hcp += points;
    if (points) tops[s]++;
    if (points === 4) aces++;
    best[s] = Math.max(best[s], points);
  }
  // An ace, or a king, queen or jack with enough small cards beside it to win a trick.
  return { hcp, len, aces, tops, stops: best.map((b, s) => b > 0 && len[s] > 4 - b) };
}
