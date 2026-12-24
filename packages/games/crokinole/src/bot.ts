// The Crokinole bots try out flicks on the real board: they aim at each rival disc and at the hole, slide every flick to its end, and keep the
// one that leaves them furthest ahead. Better bots try more of them, and try the best few again with a finger's wobble.
import type { BotDifficulty, Rng, SeatId } from '@boardgamecommons/core';
import { facing, freeNear, headingOf, pointsOf, REACH, resolve, sideOf, speedOf, startSpot, SHOTS, WIDEST, wobble, type Flick, type Move, type State } from './index.ts';
import { DISC, PEG, PEGS, RING, turn, type Spot } from './physics.ts';

interface Level {
  /** Flicks tried, then how many of the best are tried again, and how often each. */
  tries: number;
  best: number;
  again: number;
  /** The bot's own hand: how far it may miss what it chose, in hundredths of a degree and in power. */
  angle: number;
  power: number;
}
const LEVELS: Record<BotDifficulty, Level> = {
  easy: { tries: 4, best: 1, again: 0, angle: 700, power: 12 },
  normal: { tries: 14, best: 1, again: 0, angle: 250, power: 4 },
  hard: { tries: 30, best: 5, again: 6, angle: 0, power: 0 },
};
/** Strengths worth trying: soft enough to stay on the board, and hard enough to clear it. */
const HARD = [30, 45, 65];
/** Where on a rival's disc to hit it, in thousandths of an inch to the side of its middle. */
const SIDES = [0, 450, -450];
const PLACES = [0, -1400, 1400, -2800, 2800, -4200, 4200];

/** The aim, in hundredths of a degree, that sends a disc from a place on the line through a point. */
function aimAt(from: number, face: number, to: Spot): number {
  const at = startSpot(from, face);
  const [dx, dy] = [to.x - at.x, to.y - at.y];
  let [low, high] = [-WIDEST, WIDEST];
  while (high - low > 5) {
    const mid = Math.floor((low + high) / 2);
    const { sin, cos } = turn(headingOf(from, mid, face));
    if (cos * dy - sin * dx > 0) low = mid;
    else high = mid;
  }
  return low;
}

/** Whether a disc gets from `a` to `b` without touching any of `things`, whose middles it touches at `touch`. */
function clear(a: Spot, b: Spot, things: readonly Spot[], touch: number): boolean {
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  const long2 = dx * dx + dy * dy;
  return things.every((t) => {
    const [ex, ey] = [t.x - a.x, t.y - a.y];
    const along = ex * dx + ey * dy;
    if (along <= 0 || along >= long2) return true;
    const off = Math.abs(ex * dy - ey * dx);
    return off * off >= touch * touch * long2;
  });
}

export function chooseFlick(s: State, seat: SeatId, rng: Rng, difficulty: BotDifficulty): Move {
  const face = facing(s, seat);
  const side = sideOf(s, seat);
  const level = LEVELS[difficulty];
  const places = [...new Set(PLACES.map((p) => freeNear(s.discs, face, p)))].filter((p) => p !== null);
  if (!places.length) return { kind: 'pass' };

  const rivals = s.discs.filter((d) => d.side !== side);
  const tries: { flick: Flick; clear: boolean }[] = [];
  const add = (from: number, to: Spot, powers: readonly number[], past: Spot | null) => {
    const at = startSpot(from, face);
    const angle = aimAt(from, face, to);
    const open = clear(at, to, PEGS, DISC + PEG) && clear(at, to, s.discs.filter((d) => d !== past), 2 * DISC);
    for (const power of powers) tries.push({ flick: { kind: 'flick', from, angle, power }, clear: open });
  };
  if (!rivals.length) for (const from of places) add(from, { x: 0, y: 0 }, [18, 20], null);
  for (const d of rivals)
    for (const from of places) {
      const at = startSpot(from, face);
      const far = Math.max(1, Math.round(Math.sqrt((d.x - at.x) ** 2 + (d.y - at.y) ** 2)));
      for (const off of SIDES) add(from, { x: d.x + Math.round((off * (at.y - d.y)) / far), y: d.y + Math.round((off * (d.x - at.x)) / far) }, HARD, d);
    }

  const worth = (flick: Flick, angle: number, slow: number): number => {
    const shot = { seat, side, id: 'try', from: flick.from, angle, speed: Math.round((speedOf(flick.power) * (1000 + slow)) / 1000) };
    const r = resolve(s.discs, shot, face);
    const points = pointsOf({ discs: r.discs, twenties: s.twenties });
    for (const d of r.sunk) points[d.side] += 20;
    const best = Math.max(...points.filter((_, i) => i !== side));
    // A disc near the middle, behind the pegs, is harder to hit, and the last flick of a round has nobody after it to fear.
    const safe = s.taken === SHOTS - 1 ? 0 : r.discs.reduce((sum, d) => sum + (Math.abs(d.x) + Math.abs(d.y) < RING.fifteen ? 2 : 0) * (d.side === side ? 1 : -1), 0);
    return points[side] - best + safe;
  };
  const slip = (most: number) => rng.int(most + 1) + rng.int(most + 1) - most;

  // Clear ways first, in a shuffled order, so that a few tries still cover the board.
  const order = rng.shuffle(tries);
  const picked = [...order.filter((t) => t.clear), ...order.filter((t) => !t.clear)].slice(0, level.tries);
  let ranked = picked.map(({ flick }) => ({ flick, score: worth(flick, flick.angle, 0) })).sort((a, b) => b.score - a.score);
  if (level.again)
    ranked = ranked
      .slice(0, level.best)
      .map(({ flick, score }) => {
        const most = wobble(flick.power);
        let sum = score;
        for (let i = 0; i < level.again; i++) sum += worth(flick, flick.angle + slip(most.angle), slip(most.speed));
        return { flick, score: sum / (level.again + 1) };
      })
      .sort((a, b) => b.score - a.score);
  const { flick } = ranked[0];
  const held = (n: number, low: number, high: number) => Math.min(high, Math.max(low, n));
  return { ...flick, angle: held(flick.angle + slip(level.angle), -WIDEST, WIDEST), power: held(flick.power + slip(level.power), 1, 100) };
}
