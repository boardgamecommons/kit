// The same flicks for every engine: boards that fill up as they are played on, and where every disc comes to rest. No engine's own Math.random or
// text of a fraction comes into it, so two engines that give the same number here put 10,000 flicks in the same places.
import { startSpot, headingOf, speedOf, free, REACH, WIDEST } from '../src/index.ts';
import { slide, type Spot } from '../src/physics.ts';

/** Plays flicks `from` up to `to`, twelve to a board, and gives a number made from every resting place, fate and hit. */
export function places(from: number, to: number): { mark: number; hits: number; away: number } {
  let [mark, hits, away] = [0, 0, 0];
  const mix = (n: number) => (mark = (Math.imul(mark ^ n, 0x01000193) + 0x9e3779b9) | 0);
  for (let board = Math.floor(from / 12); board * 12 < to; board++) {
    let seed = board * 7919 + 17;
    const int = (n: number) => {
      seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
      return (seed >>> 8) % n;
    };
    let discs: Spot[] = [];
    for (let i = 0; i < 12; i++) {
      const face = int(4) * 9000;
      const place = int(2 * REACH + 1) - REACH;
      if (!free(discs, place, face)) continue;
      const angle = int(4) ? int(1601) - 800 : int(2 * WIDEST + 1) - WIDEST;
      const all = [...discs, startSpot(place, face)];
      const slid = slide(all, all.length - 1, headingOf(place, angle, face), speedOf(int(3) ? 5 + int(30) : 1 + int(100)));
      hits += slid.hits.length;
      mix(slid.ticks);
      slid.spots.forEach((p, k) => {
        mix(p.x);
        mix(p.y);
        mix(slid.fate[k].length);
        if (slid.fate[k] !== 'board') away++;
      });
      for (const h of slid.hits) mix(h.at * 31 + h.hard);
      discs = slid.spots.filter((_, k) => slid.fate[k] === 'board');
    }
  }
  return { mark, hits, away };
}

// What the sandbox and a browser page call.
(globalThis as any).__bgc = (_: string, args: string) => JSON.stringify(places(JSON.parse(args).from, JSON.parse(args).to));
