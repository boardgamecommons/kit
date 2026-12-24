// Discs sliding on a waxed board, in whole numbers only: the rules run on the host and on players' devices, and a flick has to end in the
// same place on all of them. Everything here is an integer below 2^53, so each product is exact, and a quotient is rounded straight back to a
// whole number. Only + - * /, Math.floor, Math.round and a checked square root are used.
// Lengths are thousandths of an inch in the rules, and 1/1024 of that (FINE) inside here. Times are ticks of 1/960 s.

/** A disc's middle, in thousandths of an inch from the middle of the board: x to the right, y down. */
export type Spot = { x: number; y: number };

export const DISC = 625;
/** The board: where each ring's line lies, and where the playing surface ends in the ditch. */
export const RING = { fifteen: 4000, ten: 8000, five: 12000, edge: 13000 } as const;
export const HOLE = 688;
export const PEG = 188;
const [A, B] = [3696, 1531];
/** Eight pegs on the fifteen line, with a gap straight ahead of every player. */
export const PEGS: readonly Spot[] = [[A, B], [B, A], [-B, A], [-A, B], [-A, -B], [-B, -A], [B, -A], [A, -B]].map(([x, y]) => ({ x, y }));

export const TICKS = 960;
const FINE = 1024;
/** How much speed a disc loses each tick to friction: 24 inches a second, every second. */
const DRAG = 27;
/** Of the speed two things meet at, the hundredths they part at. */
const BOUNCE = { disc: 88, peg: 70 };
/** No disc goes further than this in one step, so none passes through another between two looks. */
const STRIDE = 500 * FINE;
/** The longest step, in ticks. */
const LONGEST = 32;
/** A disc drops into the hole once its middle has been this near the middle of the board for this many ticks together. */
const DROP = { near: 400, ticks: 27 };
/** Its middle can't come to rest over the hole. */
const TIPS = 560;
/** How near another disc has to be, edge to edge, for a moving one to keep an eye on it. */
const NEARBY = 2000 * FINE;

// Looked up once, and in slide() nothing is unpacked from a list: both are dear on the hosted host's engine, and a flick does them thousands of
// times.
const { abs, floor, max, min, round, sqrt } = Math;

/** The whole part of a square root, exactly, for whole numbers up to 2^53. */
export function isqrt(n: number): number {
  let r = floor(sqrt(n));
  while (r * r > n) r--;
  while ((r + 1) * (r + 1) <= n) r++;
  return r;
}

const squared = (n: number) => n * n;
const ONE = 1 << 24;
/** Pi, in 2^24ths. */
const PI = 52707179;
/** The sine and cosine of an angle up to 45 degrees, in 2^24ths. */
function small(a: number): [number, number] {
  const x = round((a * PI) / 18000);
  const x2 = round((x * x) / ONE);
  const times = (v: number, by: number) => round((v * x2) / (ONE * by));
  const [x3, c2] = [times(x, 6), times(ONE, 2)];
  const [x5, c4] = [times(x3, 20), times(c2, 12)];
  return [x - x3 + x5 - times(x5, 42), ONE - c2 + c4 - times(c4, 30)];
}
/** The sine and cosine of an angle in hundredths of a degree, in 2^24ths. */
export function turn(angle: number): { sin: number; cos: number } {
  const a = ((angle % 36000) + 36000) % 36000;
  const quarter = floor((a + 4500) / 9000);
  const rest = a - quarter * 9000;
  const [s, c] = small(abs(rest));
  const sin = rest < 0 ? -s : s;
  const [x, y] = [[c, sin], [-sin, c], [-c, -sin], [sin, -c]][quarter % 4];
  return { sin: y + 0, cos: x + 0 };
}
/** A point turned about the middle of the board, clockwise as players see it. */
export function rotate(p: Spot, angle: number): Spot {
  const { sin, cos } = turn(angle);
  return { x: round((p.x * cos - p.y * sin) / ONE), y: round((p.x * sin + p.y * cos) / ONE) };
}

export interface Hit {
  /** The tick it happened. */
  at: number;
  kind: 'disc' | 'peg' | 'hole' | 'ditch';
  /** Which disc, and which other disc or peg. */
  a: number;
  b: number;
  /** How hard, in thousandths of an inch a second. */
  hard: number;
}
/** Hears where each moving disc is after a step. */
export type Watch = (tick: number, disc: number, x: number, y: number) => void;
export interface Slid {
  /** Where each disc came to rest. */
  spots: Spot[];
  /** What became of each: it lies on the board, dropped in the hole, or left it for the ditch. */
  fate: ('board' | 'hole' | 'ditch')[];
  hits: Hit[];
  ticks: number;
}

/** Slides disc `shot` off at `speed`, in thousandths of an inch a second, towards `heading`, in hundredths of a degree from straight right,
 * and follows every disc until all lie still. */
export function slide(discs: readonly Spot[], shot: number, heading: number, speed: number, watch?: Watch): Slid {
  const n = discs.length;
  const x = discs.map((d) => d.x * FINE);
  const y = discs.map((d) => d.y * FINE);
  const vx = discs.map(() => 0);
  const vy = discs.map(() => 0);
  const over = discs.map(() => 0);
  const fate: Slid['fate'] = discs.map(() => 'board');
  const hits: Hit[] = [];
  const dir = turn(heading);
  const start = round((speed * FINE) / TICKS);
  vx[shot] = round((start * dir.cos) / ONE);
  vy[shot] = round((start * dir.sin) / ONE);
  const speedNow = (i: number) => hard(isqrt(vx[i] * vx[i] + vy[i] * vy[i]));
  let moving = [shot];
  let tick = 0;

  const wide = 2 * DISC * FINE;
  const wide2 = wide * wide;
  const post = (DISC + PEG) * FINE;
  const post2 = post * post;
  const pegX = PEGS.map((p) => p.x * FINE);
  const pegY = PEGS.map((p) => p.y * FINE);
  // How far from the middle, squared, a disc is while it may touch a peg, when it leaves the board, and while it lies over the hole.
  const inner = squared((RING.fifteen - DISC - PEG) * FINE);
  const outer = squared((RING.fifteen + DISC + PEG) * FINE);
  const edge = squared(RING.edge * FINE);
  const mouth = squared(DROP.near * FINE);
  const tips = squared(TIPS * FINE);
  const hard = (v: number) => round((v * TICKS) / FINE);

  /** How long ago two things `gap` apart now, closing at (wx, wy), first touched, in 256ths of a tick. */
  const since = (dx: number, dy: number, wx: number, wy: number, touch: number): number => {
    const ex = round(dx / FINE);
    const ey = round(dy / FINE);
    const ux = round(wx / 16);
    const uy = round(wy / 16);
    const w2 = ux * ux + uy * uy;
    if (w2 === 0) return 0;
    const dot = ex * ux + ey * uy;
    const deep = max(0, touch * touch - ex * ex - ey * ey);
    return floor(((dot + isqrt(dot * dot + w2 * deep)) * 16384) / w2);
  };
  const back = (i: number, t: number) => {
    x[i] -= round((vx[i] * t) / 256);
    y[i] -= round((vy[i] * t) / 256);
  };

  // The hosted host allows a move 25 ms, and a crowded board has over 20 discs, so a moving disc looks only at those nearby, until anything has
  // gone far enough for another to have come near. That changes what is looked at and never what happens. `gone` is how much nearer any two may have come so far.
  const all = discs.map((_, i) => i);
  const nearby: number[][] = discs.map(() => all);
  const until = discs.map(() => 0);
  let gone = 0;
  const lookRound = (i: number) => {
    const found: number[] = [];
    const reach = wide + NEARBY;
    const [xi, yi] = [x[i], y[i]];
    for (let j = 0; j < n; j++) if (j !== i && fate[j] === 'board' && abs(x[j] - xi) < reach && abs(y[j] - yi) < reach) found.push(j);
    nearby[i] = found;
    until[i] = gone + NEARBY;
  };

  while (moving.length) {
    // The fastest disc sets the step, so a slow finish takes few of them.
    let top = 0;
    for (let m = 0; m < moving.length; m++) top = max(top, abs(vx[moving[m]]), abs(vy[moving[m]]));
    let k = LONGEST;
    while (k > 1 && top * k > STRIDE) k >>= 1;
    tick += k;
    // Both of two discs may have moved, and there is a little for the rounding.
    gone += 2 * top * k + 4;
    // What friction takes off a disc's speed in this step, and off the way it goes.
    const lost = DRAG * k;
    const fall = round((DRAG * k * k) / 2);
    let ended = false;
    let woke = false;
    for (let m = 0; m < moving.length; m++) {
      const i = moving[m];
      const ux = vx[i];
      const uy = vy[i];
      const s = isqrt(ux * ux + uy * uy);
      if (s <= lost) {
        // It stops within this step, after s² / 2a.
        const far = round((s * s) / (2 * DRAG));
        if (s) {
          x[i] += round((ux * far) / s);
          y[i] += round((uy * far) / s);
        }
        vx[i] = vy[i] = 0;
      } else {
        const far = s * k - fall;
        x[i] += round((ux * far) / s);
        y[i] += round((uy * far) / s);
        vx[i] = round((ux * (s - lost)) / s);
        vy[i] = round((uy * (s - lost)) / s);
      }
    }
    // A disc woken by a hit is looked at in the same step, so a row of touching discs passes the blow along.
    for (let m = 0; m < moving.length; m++) {
      const i = moving[m];
      if (fate[i] !== 'board') continue;
      if (gone >= until[i]) lookRound(i);
      let near = nearby[i];
      for (let q = 0; q < near.length; q++) {
        const j = near[q];
        if (j === i || fate[j] !== 'board') continue;
        let dx = x[j] - x[i];
        if (dx >= wide || dx <= -wide) continue;
        let dy = y[j] - y[i];
        if (dy >= wide || dy <= -wide || dx * dx + dy * dy >= wide2) continue;
        const wx = vx[j] - vx[i];
        const wy = vy[j] - vy[i];
        if (dx * wx + dy * wy >= 0) continue;
        const t = min(since(dx, dy, wx, wy, 2 * DISC), k * 256);
        back(i, t);
        back(j, t);
        dx = x[j] - x[i];
        dy = y[j] - y[i];
        const len = isqrt(dx * dx + dy * dy) || 1;
        const meet = -round((dx * wx + dy * wy) / len);
        const push = round((meet * (100 + BOUNCE.disc)) / 200);
        const px = round((push * dx) / len);
        const py = round((push * dy) / len);
        vx[i] -= px;
        vy[i] -= py;
        vx[j] += px;
        vy[j] += py;
        back(i, -t);
        back(j, -t);
        if (!moving.includes(j)) {
          moving.push(j);
          until[j] = 0;
          woke = true;
        }
        hits.push({ at: tick, kind: 'disc', a: i, b: j, hard: hard(meet) });
        // A hit puts both where they would have been, up to this far away.
        gone += 3 * top * k + 4;
        if (gone >= until[i] && near !== all) {
          near = all;
          q = j;
        }
      }
      const far = x[i] * x[i] + y[i] * y[i];
      if (far > inner && far < outer)
        for (let p = 0; p < pegX.length; p++) {
          let dx = pegX[p] - x[i];
          if (dx >= post || dx <= -post) continue;
          let dy = pegY[p] - y[i];
          if (dx * dx + dy * dy >= post2) continue;
          if (dx * vx[i] + dy * vy[i] <= 0) continue;
          const t = min(since(dx, dy, -vx[i], -vy[i], DISC + PEG), k * 256);
          back(i, t);
          dx = pegX[p] - x[i];
          dy = pegY[p] - y[i];
          const len = isqrt(dx * dx + dy * dy) || 1;
          const meet = round((dx * vx[i] + dy * vy[i]) / len);
          const push = round((meet * (100 + BOUNCE.peg)) / 100);
          vx[i] -= round((push * dx) / len);
          vy[i] -= round((push * dy) / len);
          back(i, -t);
          gone += 3 * top * k + 4;
          hits.push({ at: tick, kind: 'peg', a: i, b: p, hard: hard(meet) });
        }
    }
    for (let m = 0; m < moving.length; m++) {
      const i = moving[m];
      const far = x[i] * x[i] + y[i] * y[i];
      const still = vx[i] === 0 && vy[i] === 0;
      if (far > edge) {
        fate[i] = 'ditch';
        hits.push({ at: tick, kind: 'ditch', a: i, b: -1, hard: speedNow(i) });
      } else if (far < mouth) {
        over[i] += k;
        if (over[i] >= DROP.ticks || (still && far < tips)) {
          fate[i] = 'hole';
          hits.push({ at: tick, kind: 'hole', a: i, b: -1, hard: speedNow(i) });
        }
      } else over[i] = 0;
      watch?.(tick, i, x[i] / FINE, y[i] / FINE);
      if (still || fate[i] !== 'board') ended = true;
    }
    if (ended) moving = moving.filter((i) => fate[i] === 'board' && (vx[i] !== 0 || vy[i] !== 0));
    if (woke) moving.sort((a, b) => a - b);
  }
  return { spots: discs.map((_, i) => ({ x: round(x[i] / FINE) + 0, y: round(y[i] / FINE) + 0 })), fate, hits, ticks: tick };
}
