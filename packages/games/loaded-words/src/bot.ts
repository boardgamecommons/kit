// A bot that reads meaning from a table of numbers (meanings.ts). It fills an empty seat: it loads, weighs and names sensibly, and misses
// the jokes, memories and double meanings that people play on.
import type { Rng } from '@boardgamecommons/core';
import type { Move, Tip, View, Weighing } from './index.ts';
import { MEANINGS, MIDDLE, SPREAD, WIDTH } from './meanings.ts';
import { WORDS, wordAt } from './words.ts';

/** Read once, when a bot first asks: the host may start the rules afresh for each move, and most moves need no bot. */
let numbers: Map<string, number[]> | null = null;
function read(): Map<string, number[]> {
  const rows = WORDS.map((_, i) => {
    const v = Array.from(MEANINGS.slice(i * WIDTH, (i + 1) * WIDTH), (c) => c.charCodeAt(0) - 80);
    const len = Math.sqrt(v.reduce((n, x) => n + x * x, 0));
    return v.map((x) => x / len);
  });
  return new Map(WORDS.flatMap((_, i) => [[wordAt(i, 'au'), rows[i]] as const, [wordAt(i, 'us'), rows[i]] as const]));
}

/** How much two words have to do with each other: 0 for two at random, 2 for close. */
export function likeness(a: string, b: string): number {
  numbers ??= read();
  const [x, y] = [numbers.get(a)!, numbers.get(b)!];
  return (x.reduce((n, v, i) => n + v * y[i], 0) - MIDDLE) / SPREAD;
}

/** A bot's own slant on two words, the same each time it is asked. Without it, two bots on a team think as one and read each other's minds. */
function slant(seat: string, a: string, b: string): number {
  let h = 2166136261;
  for (const c of `${seat}|${a < b ? `${a}|${b}` : `${b}|${a}`}`) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  let sum = 0;
  for (let i = 0; i < 4; i++) {
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h ^= h >>> 13;
    sum += (h >>> 0) / 4294967296 - 0.5;
  }
  // Four even spreads added up are close to a bell of width 0.58.
  return sum / 0.58;
}
/** What `seat` makes of two words: mostly what everyone thinks. */
const thinks = (seat: string, a: string, b: string) => 0.8 * likeness(a, b) + 0.6 * slant(seat, a, b);

const TIPS: Tip[] = [-2, -1, 1, 2];
/** How far apart two likenesses are when a scale tips each way. */
const PULL: Record<Tip, number> = { [-2]: -2.4, [-1]: -0.8, 1: 0.8, 2: 2.4 };

/** How well a weighing fits `word` to `seat`, as the log of a chance. */
export function fit(seat: string, word: string, w: Weighing): number {
  const pull = thinks(seat, word, w.answer) - thinks(seat, word, w.load);
  const near = TIPS.map((t) => Math.exp(-((pull - PULL[t]) ** 2) / 2.4));
  return Math.log((near[TIPS.indexOf(w.tip)] + 0.02) / (near.reduce((n, x) => n + x, 0) + 0.08));
}

const chances = (scores: number[]): number[] => {
  const top = Math.max(...scores);
  const up = scores.map((s) => Math.exp(s - top));
  const sum = up.reduce((n, x) => n + x, 0);
  return up.map((x) => x / sum);
};
const best = <T>(items: readonly T[], score: (t: T) => number): T => {
  let [top, at] = [-Infinity, items[0]];
  for (const t of items) {
    const s = score(t);
    if (s > top) [top, at] = [s, t];
  }
  return at;
};

/** The words `team` may still be looking for, and how likely each looks to `seat` from its weighings. */
export function reading(v: View, team: string, seat: string): { word: string; chance: number }[] {
  const open = v.board.filter((c) => !c.off.includes(team)).map((c) => c.word);
  const p = chances(open.map((w) => v.sides[team].weighings.reduce((n, x) => n + fit(seat, w, x), 0)));
  return open.map((word, i) => ({ word, chance: p[i] }));
}

/** How freely a weigher strays from its best weighing. Higher hides the word better from someone who runs this bot, and helps its team less. */
const WAVER = 0.25;

/** A move from what this seat sees, never from the state. */
export function chooseMove(v: View, seat: string, rng: Rng): Move {
  const team = v.teams[seat];
  const rival = Object.keys(v.sides).find((t) => t !== team)!;
  const doubt = () => (rng.next() - 0.5) * 0.6;
  if (v.phase === 'load') {
    // The word that has equally much, or equally little, to do with everything they may be looking for.
    const left = reading(v, rival, seat);
    return {
      kind: 'load',
      word: best(v.tray, (x) => {
        const like = left.map((l) => thinks(seat, l.word, x));
        const mid = like.reduce((n, l, i) => n + l * left[i].chance, 0);
        return -like.reduce((n, l, i) => n + Math.abs(l - mid) * left[i].chance, 0) + doubt() * 0.3;
      }),
    };
  }
  if (v.phase === 'weigh') {
    const secret = v.mark!.slice(v.mark!.indexOf(':') + 1);
    const load = v.sides[team].load!;
    const open = v.board.filter((c) => !c.off.includes(team)).map((c) => c.word);
    const so = open.map((w) => v.sides[team].weighings.reduce((n, x) => n + fit(seat, w, x), 0));
    // Any weighing is possible, only less likely the worse it is, so nobody can try each word on a bot to see which one it would weigh so.
    const waver = () => -WAVER * Math.log(-Math.log(rng.next() || Number.EPSILON));
    const options = v.tray.flatMap((word) => TIPS.map((tip) => ({ word, tip })));
    const { word, tip } = best(options, (o) => Math.log(chances(open.map((w, i) => so[i] + fit(seat, w, { load, answer: o.word, tip: o.tip })))[open.indexOf(secret)]) + waver());
    return { kind: 'weigh', word, tip };
  }
  return { kind: 'name', word: best(reading(v, team, seat), (r) => Math.log(r.chance) + doubt()).word };
}
