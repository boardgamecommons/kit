// The Backgammon bots weigh every position a roll can lead to with the network in net.ts and take the best. Easy and normal misjudge each one
// by a random amount. The cube goes by the same chances, worth more or less by what the match still needs.
import type { BotDifficulty, Rng } from '@boardgamecommons/core';
import { BAR, turned, turns, won, type Position, type Step } from './board.ts';
import { chances, changed, equity, sums, type Chances } from './net.ts';
import { unpack } from './pack.ts';
import { WEIGHTS } from './weights.ts';

/** How far off a bot's judgement of a position is likely to be, in points. */
const SLIP: Record<BotDifficulty, number> = { easy: 0.45, normal: 0.13, hard: 0 };

let weights: Float64Array | null = null;
const net = () => (weights ??= unpack(WEIGHTS));

/** A number near 0, as often above as below. */
const wobble = (rng: Rng) => rng.next() + rng.next() + rng.next() - 1.5;

/** What the network leaves out: once a gammon is as good as lost, it costs three points, not two, while a checker stands in the winner's home. */
const RUN = 0.02;

/** What a turn that ends at `after` is worth, in points. */
export function judge(c: Chances, after: Position): number {
  let far = 0;
  for (let at = 19; at <= BAR; at++) far += after[at] * (at - 18);
  return equity(c) - c[2] ** 6 * far * RUN;
}

export function chooseTurn(p: Position, left: readonly number[], rng: Rng, difficulty: BotDifficulty): Step[] {
  // None of 368,000 rolls had more turns than this, and a host stops a bot after a second.
  const ways = turns(p, left).slice(0, 1200);
  if (ways.length === 1) return ways[0].steps;
  const w = net();
  const h = sums(w, p);
  let [best, top] = [ways[0].steps, -Infinity];
  for (const { steps, after } of ways) {
    const value = won(after) ? 9 : judge(chances(w, changed(w, h, p, after)), after) + (SLIP[difficulty] ? SLIP[difficulty] * 2 * wobble(rng) : 0);
    if (value > top) [best, top] = [steps, value];
  }
  return best;
}

/** What the game is worth now, and the points each player still needs, mine first. Null outside a match. */
export interface Stakes { value: number; away: [number, number] | null }

/** The chance of winning the match when I need `a` points and they need `b`. A rule of thumb, near enough for a bot. */
function match(a: number, b: number): number {
  if (a <= 0) return 1;
  if (b <= 0) return 0;
  return 0.5 + (0.85 * (b - a)) / (Math.max(a, b) + 6);
}

/** What winning `points` (or losing them, below 0) is worth to me: the points themselves, or what they do for the match on the same scale. */
function gain({ away, value }: Stakes, points: number): number {
  if (!away) return points;
  const at = (n: number) => match(away[0] - Math.max(0, n), away[1] - Math.max(0, -n));
  return ((at(points) - at(0)) * 2 * value) / (at(value) - at(-value));
}

/** What playing on is worth to me with the cube at `value`. */
const playOn = ([win, gammon, lost]: Chances, s: Stakes, value: number): number =>
  (win - gammon) * gain(s, value) + gammon * gain(s, value * 2) + (1 - win - lost) * gain(s, -value) + lost * gain(s, -value * 2);

/** Owning the cube is worth something by itself: it may be turned later. */
const OWNING = 0.2;
/** How much better a double has to look, with the cube still mine to use later. */
const PATIENCE = 0.22;

/** The chances before a roll of the player who is to throw. */
function beforeRoll(p: Position): Chances {
  const w = net();
  const [win, gammon, lost] = chances(w, sums(w, turned(p)));
  return [1 - win, lost, gammon];
}

const blur = (c: Chances, rng: Rng, difficulty: BotDifficulty): Chances => {
  const slip = SLIP[difficulty] ? (SLIP[difficulty] / 2) * wobble(rng) : 0;
  return [Math.max(c[1], Math.min(1 - c[2], c[0] + slip)), c[1], c[2]];
};

export function wantsToDouble(p: Position, s: Stakes, rng: Rng, difficulty: BotDifficulty): boolean {
  const c = blur(beforeRoll(p), rng, difficulty);
  const now = playOn(c, s, s.value) / s.value;
  const taken = playOn(c, s, s.value * 2) / s.value - OWNING;
  const dropped = gain(s, s.value) / s.value;
  // Once they would drop, doubling ends it, unless a gammon is likely enough to play on for.
  return dropped <= taken ? now < dropped : taken > now + PATIENCE;
}

/** `p` is seen by the player who was doubled, whose rival is about to roll. */
export function wantsToTake(p: Position, s: Stakes, rng: Rng, difficulty: BotDifficulty): boolean {
  const w = net();
  const c = blur(chances(w, sums(w, p)), rng, difficulty);
  return playOn(c, s, s.value * 2) + OWNING * s.value > gain(s, -s.value);
}
