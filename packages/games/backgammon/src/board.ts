// The backgammon board as numbers, for the rules, the bots and the table. A position is always seen by the player to move, who counts points
// from their own side: 24 to 1, then off. The same point is 25 minus its number to the other player.

/** Mine in 0 to 25, theirs in 26 to 51, each by its owner's own count: 0 is off the board, 25 is the bar. */
export type Position = Int8Array;
/** One checker, one die: from a point (25 is the bar) to a point (0 is off). */
export type Step = [from: number, to: number];
export interface Turn { steps: Step[]; after: Position }
/** A turn as one move: `24/20 13/9`, each step in the mover's own count. A roll can have over 1,000 turns, and a host reads and writes a
 * string many times faster than nested lists. */
export const written = (steps: readonly Step[]): string => steps.map(([from, to]) => `${from}/${to}`).join(' ');
export const stepsOf = (turn: string): Step[] => turn.split(' ').map((s) => s.split('/').map(Number) as Step);

export const BAR = 25;
export const OFF = 0;
const THEIRS = 26;
/** Point and checkers at the start, the same for both. */
export const START = [[24, 2], [13, 5], [8, 3], [6, 5]] as const;

export const mine = (p: Position, point: number): number => p[point];
/** Their checkers on one of my points. */
export const theirs = (p: Position, point: number): number => p[THEIRS + 25 - point];
export const read = (me: readonly number[], them: readonly number[]): Position => Int8Array.from([...me, ...them]);
/** The same position as the other player sees it. */
export function turned(p: Position): Position {
  const out = new Int8Array(52);
  out.set(p.subarray(THEIRS), 0);
  out.set(p.subarray(0, THEIRS), THEIRS);
  return out;
}
export const keyOf = (p: Position): string => String.fromCharCode.apply(null, p as unknown as number[]);
export const won = (p: Position): boolean => p[OFF] === 15;
/** The numbers a roll gives to play: a double is played four times. */
export const numbers = ([a, b]: readonly number[]): number[] => (a === b ? [a, a, a, a] : [a, b]);

/** Steps still to go to bring everyone off. */
export function pips(p: Position, them = false): number {
  let n = 0;
  for (let i = 1; i <= BAR; i++) n += i * p[(them ? THEIRS : 0) + i];
  return n;
}

/** My rearmost checker. */
function rear(p: Position): number {
  let i = BAR;
  while (i > 0 && !p[i]) i--;
  return i;
}

/** Where a checker on `from` lands with `die`, or a reason why it can't. */
export function land(p: Position, from: number, die: number): number | string {
  if (!p[from]) return 'You have no checker there.';
  if (from !== BAR && p[BAR]) return 'Your checker on the bar has to come in first.';
  const to = from - die;
  if (to > 0) return p[THEIRS + 25 - to] > 1 ? 'They hold that point with two or more checkers.' : to;
  const last = rear(p);
  if (last > 6) return 'Bring all your checkers home before you take one off.';
  if (to < 0 && from !== last) return 'A higher die takes off your rearmost checker.';
  return OFF;
}

/** The position after one checker moves. A lone checker of theirs where it lands goes to the bar. */
export function step(p: Position, from: number, to: number): Position {
  const next = p.slice();
  next[from]--;
  next[to]++;
  if (to > 0 && next[THEIRS + 25 - to] === 1) {
    next[THEIRS + 25 - to] = 0;
    next[THEIRS + BAR]++;
  }
  return next;
}

/** Moves one checker of `p` itself. True when it hit, for `back`. */
function go(p: Position, from: number, to: number): boolean {
  p[from]--;
  p[to]++;
  if (to === OFF || p[THEIRS + 25 - to] !== 1) return false;
  p[THEIRS + 25 - to] = 0;
  p[THEIRS + BAR]++;
  return true;
}
function back(p: Position, from: number, to: number, hit: boolean): void {
  p[from]++;
  p[to]--;
  if (!hit) return;
  p[THEIRS + 25 - to] = 1;
  p[THEIRS + BAR]--;
}

/** Whether any checker can move by `die`. */
function any(p: Position, die: number): boolean {
  for (let i = p[BAR] ? BAR : 24; i > (p[BAR] ? 24 : 0); i--) if (p[i] && typeof land(p, i, die) === 'number') return true;
  return false;
}

/** How many of the numbers `left` can be played. */
export function longest(p: Position, left: readonly number[]): number {
  if (left.length < 2) return left.length && any(p, left[0]) ? 1 : 0;
  const at = p.slice();
  if (left[0] === left[1]) {
    // With one number no checker's move takes another's away, so playing whatever comes first never costs a move.
    let n = 0;
    for (let i = BAR; i > 0 && n < left.length; i--)
      for (let to = at[i] ? land(at, i, left[0]) : ''; typeof to === 'number' && n < left.length; to = at[i] ? land(at, i, left[0]) : '') {
        go(at, i, to);
        n++;
      }
    return n;
  }
  let most = 0;
  for (const [die, then] of [left, [left[1], left[0]]])
    for (let i = at[BAR] ? BAR : 24, end = at[BAR] ? 24 : 0; i > end; i--) {
      const to = at[i] ? land(at, i, die) : '';
      if (typeof to !== 'number') continue;
      most = 1;
      const hit = go(at, i, to);
      const both = any(at, then);
      back(at, i, to, hit);
      if (both) return 2;
    }
  return most;
}

/** Every way to play one number `most` times. The same steps in another order end the same, so each turn is found once: from the rear
 * forwards. A roll can have over 1,000 of these and a host gives all of them 25 ms, so this looks at nothing twice. */
function doubled(at: Position, die: number, most: number, out: string[]): void {
  // A hit opens nothing that was shut, and only my own checkers move, so theirs are read once.
  const places = Array.from({ length: 26 }, (_, i) => i);
  const ends = places.map((i) => Math.max(OFF, i - die));
  const names = places.map((i) => `${i}/${ends[i]}`);
  const shut = ends.map((to) => to > 0 && at[THEIRS + 25 - to] > 1);
  let away = 0;
  for (let i = 7; i <= BAR; i++) away += at[i];
  const deeper = (from: number, behind: boolean, more: number, before: string) => {
    for (let i = from; i > 0; i--) {
      if (!at[i]) continue;
      if (i > die ? !shut[i] : !away && (i === die || !behind)) {
        const turn = before + names[i];
        if (more === 1) out.push(turn);
        else {
          const to = ends[i];
          const home = i > 6 && to <= 6;
          at[i]--;
          at[to]++;
          if (home) away--;
          deeper(i, behind, more - 1, `${turn} `);
          if (home) away++;
          at[i]++;
          at[to]--;
        }
      }
      if (i === BAR) return;
      behind = true;
    }
  };
  deeper(BAR, false, most, '');
}

/** How many ways there are to play a double four times, counted without listing them. It can say a few too many near the end of a game, when
 * only some of the checkers may be taken off, and never too few. */
export function many(p: Position, die: number): number {
  const times = 4;
  let away = 0;
  for (let i = 7; i <= BAR; i++) away += p[i];
  let total = [1, 0, 0, 0, 0];
  // A checker only ever meets the points a whole number of `die` apart, so each such line of points is counted by itself.
  for (let top = BAR; top > BAR - die; top--) {
    /** Ways so far, by how many moved from the last point and how many in all. */
    let ways = [[1, 0, 0, 0, 0]];
    for (let i = top; i > 0; i -= die) {
      const free = i > die ? p[THEIRS + 25 - (i - die)] < 2 : away < times;
      const next = total.map(() => [0, 0, 0, 0, 0]);
      ways.forEach((row, came) => row.forEach((n, used) => {
        const most = n && free ? Math.min(p[i] + came, times - used) : 0;
        if (n) for (let k = i === BAR ? Math.min(p[BAR], times) : 0; k <= most; k++) next[k][used + k] += n;
      }));
      ways = next;
    }
    const line = total.map((_, used) => ways.reduce((sum, row) => sum + row[used], 0));
    total = total.map((_, used) => total.slice(0, used + 1).reduce((sum, n, k) => sum + n * line[used - k], 0));
  }
  return total[times];
}

/** Every way to play the numbers `left`, one for each position it can end in, with the rearmost checker first. As many numbers as can be
 * played must be, and when only one of two can, the larger if it can. Empty when nothing can be played. */
export function ways(p: Position, left: readonly number[]): string[] {
  const most = longest(p, left);
  if (!most) return [];
  const at = p.slice();
  const out: string[] = [];
  if (left.length > 2 || left[0] === left[1]) {
    doubled(at, left[0], most, out);
    return out;
  }
  const [high, low] = left.length < 2 || left[0] > left[1] ? left : [left[1], left[0]];
  if (most === 1) {
    const die = any(p, high) ? high : low;
    for (let i = BAR; i > 0; i--) {
      const to = p[i] ? land(p, i, die) : '';
      if (typeof to === 'number') out.push(`${i}/${to}`);
    }
    return out;
  }
  // Two orders that move the same checkers end the same, unless one checker goes all the way and hits on the way.
  const seen = new Set<string>();
  for (const [die, then] of [[high, low], [low, high]])
    for (let i = BAR; i > 0; i--) {
      const to = at[i] ? land(at, i, die) : '';
      if (typeof to !== 'number') continue;
      const hit = go(at, i, to);
      for (let k = BAR; k > 0; k--) {
        const end = at[k] ? land(at, k, then) : '';
        if (typeof end !== 'number') continue;
        const last = go(at, k, end);
        const key = keyOf(at);
        if (!seen.has(key)) {
          seen.add(key);
          out.push(`${i}/${to} ${k}/${end}`);
        }
        back(at, k, end, last);
      }
      back(at, i, to, hit);
    }
  return out;
}

/** The same with where each ends. */
export const turns = (p: Position, left: readonly number[]): Turn[] =>
  ways(p, left).map((turn) => {
    const steps = stepsOf(turn);
    const after = p.slice();
    for (const [from, to] of steps) go(after, from, to);
    return { steps, after };
  });

export interface Next { from: number; to: number; die: number; after: Position; left: number[] }

/** The single steps that can come next with the numbers `left`: only those that still let the whole turn be played as the rules ask. */
export function nextSteps(p: Position, left: readonly number[]): Next[] {
  const most = longest(p, left);
  const out: Next[] = [];
  if (!most) return out;
  const sizes = [...new Set(left)].sort((a, b) => b - a);
  // When only one can be played, it is the larger if that moves at all.
  for (const die of most === 1 ? [sizes.find((d) => any(p, d))!] : sizes) {
    const rest = left.filter((_, i) => i !== left.indexOf(die));
    for (let from = p[BAR] ? BAR : 24; from > (p[BAR] ? 24 : 0); from--) {
      const to = p[from] ? land(p, from, die) : '';
      if (typeof to !== 'number') continue;
      const after = step(p, from, to);
      if (longest(after, rest) === most - 1) out.push({ from, to, die, after, left: rest });
    }
  }
  return out;
}

/** What a win is worth before the cube: 1, 2 when the loser has taken nobody off, 3 when one of theirs is also on the bar or in the
 * winner's home. `p` is as the winner sees it. */
export function worth(p: Position): 1 | 2 | 3 {
  if (p[THEIRS + OFF]) return 1;
  for (let i = 19; i <= BAR; i++) if (p[THEIRS + i]) return 3;
  return 2;
}

/** A turn as players write it: `bar/20*, 13/7(2)`. A checker that moves on is written once, and * marks a hit. */
export function notation(steps: readonly { from: number; to: number; hit?: boolean }[]): string {
  const runs: { from: number; to: number; text: string }[] = [];
  const name = (n: number) => (n === BAR ? 'bar' : n === OFF ? 'off' : String(n));
  for (const s of steps) {
    const on = s.from !== BAR && runs.find((r) => r.to === s.from);
    const end = `/${name(s.to)}${s.hit ? '*' : ''}`;
    if (on) (on.text = on.text.endsWith('*') ? on.text + end : on.text.slice(0, on.text.lastIndexOf('/')) + end), (on.to = s.to);
    else runs.push({ from: s.from, to: s.to, text: name(s.from) + end });
  }
  const count = new Map<string, number>();
  for (const r of runs) count.set(r.text, (count.get(r.text) ?? 0) + 1);
  return [...count].map(([text, n]) => (n > 1 ? `${text}(${n})` : text)).join(', ');
}
