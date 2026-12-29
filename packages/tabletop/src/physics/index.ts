// Fixed-point positions and velocities. Each board unit holds 2048 subunits.
// Time is in 1/960 s ticks. Crokinole uses thousandths of an inch.
export const TICKS = 960;
const STEP = 8; // 120 Hz, with 256 contact times per tick
const FINE = 2048;
const { abs, floor, max, min, round, sqrt } = Math;
/** The whole part of a square root, exactly, for whole numbers up to 2^53. */
export function isqrt(n: number): number {
  let r = floor(sqrt(n));
  while (r * r > n) r--;
  while ((r + 1) * (r + 1) <= n) r++;
  return r;
}

export type Point = { x: number; y: number };
/** Positions and speeds in board units and seconds, spin in turns per second. */
export type Body = Point & { vx: number; vy: number; spin: number; active: boolean };
export type Impact = Point & {
  tick: number; kind: 'disc' | 'peg' | 'rail' | 'hole20'; impulse: number; a: number; b: number;
};
export interface Board {
  radius: number;
  pegRadius: number;
  pegs: readonly Point[];
  /** Radii traced by a disc centre. The drop into the gutter is irreversible. */
  gutter: number;
  rail: number;
  drag: number;
  gutterDrag: number;
  hole?: { mouth: number; lip: number; dwell: number };
}
export type Watch = (tick: number, disc: number, x: number, y: number, angle: number) => void;

/** First entry into a circle (exit for the enclosing rail), in 1/256 ticks.
 * Project onto the direction of travel before squaring to keep products exact.
 * Resolve at 1/16 board unit, including when BOTH endpoints miss the circle. */
function contact(x: number, y: number, u: number, v: number, radius: number, exit = false): number {
  const speed = isqrt(u * u + v * v);
  if (!speed) return Infinity;
  const along = round((x * u + y * v) / (128 * speed));
  if (!exit && along >= 0) return Infinity;
  const across = round((x * v - y * u) / (128 * speed));
  const chord = (radius * 16) ** 2 - across * across;
  if (chord <= 0) return Infinity;
  const distance = (exit ? 1 : -1) * isqrt(chord) - along;
  return max(0, round(distance * 32768 / speed));
}

/** Integrate to rest. The input order breaks simultaneous contact ties. */
export function simulate(board: Board, bodies: readonly Body[], watch?: Watch) {
  const { radius, pegs, pegRadius, gutter, rail, hole } = board;
  const x = bodies.map(d => round(d.x * FINE));
  const y = bodies.map(d => round(d.y * FINE));
  const vx = bodies.map(d => round(d.vx * FINE / TICKS));
  const vy = bodies.map(d => round(d.vy * FINE / TICKS));
  const spin = bodies.map(d => round(d.spin * 256));
  const angle = bodies.map(() => 0);
  const over = bodies.map(() => 0);
  const outside = bodies.map((_, i) => x[i] ** 2 + y[i] ** 2 >= (gutter * FINE) ** 2);
  const active = bodies.map(d => d.active);
  const impacts: Impact[] = [];
  const moving = bodies.map((_, i) => i).filter(i => active[i] && (vx[i] || vy[i]));
  const wax = max(1, round(board.drag * FINE / TICKS ** 2));
  const matte = max(1, round(board.gutterDrag * FINE / TICKS ** 2));
  // Sliding friction rises as the last film of wax gives way, and at high speed.
  const resistance = (speed: number) => wax + (speed < 6000 ? round((6000 - speed) * wax / 18000)
    : min(wax, max(0, floor((speed - 74000) / 5000))));
  const bounced = bodies.map(() => false);
  const wide = 2 * radius, post = radius + pegRadius;
  // Reuse a conservative neighbourhood until two centres could have closed the margin.
  const margin = 3200 * FINE;
  const nearby: number[][] = bodies.map(() => []);
  const posts: number[][] = bodies.map(() => []);
  const until = bodies.map(() => 0);
  const pegX = pegs.map(p => p.x * FINE), pegY = pegs.map(p => p.y * FINE);
  let travel = 0;
  function refresh(i: number, reach: number) {
    const gap = max(margin, 2 * reach);
    const discs = nearby[i], pins = posts[i];
    discs.length = pins.length = 0;
    for (let j = 0; j < bodies.length; j++)
      if (i !== j && abs(x[i] - x[j]) <= wide * FINE + gap && abs(y[i] - y[j]) <= wide * FINE + gap) discs.push(j);
    for (let j = 0; j < pegs.length; j++)
      if (abs(x[i] - pegX[j]) <= post * FINE + gap && abs(y[i] - pegY[j]) <= post * FINE + gap) pins.push(j);
    until[i] = travel + gap;
  }
  let tick = 0;
  function hit(i: number, j: number, kind: Impact['kind'], speed: number) {
    impacts.push({ tick, kind, a: i, b: j, impulse: round(speed * TICKS / FINE), x: round(x[i] / FINE), y: round(y[i] / FINE) });
  }
  while (moving.length) {
    tick += STEP;
    // Half of friction before travel, half afterwards (trapezoidal distance).
    let top = 0;
    for (let m = 0; m < moving.length; m++) {
      const i = moving[m];
      const speed = isqrt(vx[i] ** 2 + vy[i] ** 2);
      const drag = outside[i] ? matte : resistance(speed);
      const mid = speed <= drag * STEP ? round(speed * speed / (2 * drag * STEP)) : speed - drag * STEP / 2;
      vx[i] = round(vx[i] * mid / speed);
      vy[i] = round(vy[i] * mid / speed);
      top = max(top, mid);
    }
    let left = STEP * 256;
    for (let contacts = 0; left && contacts < 64; contacts++) {
      let time = left + 1, a = -1, b = -1;
      let kind: Impact['kind'] = 'rail';
      const reach = Math.ceil(top * left / 256) + 128;
      for (let m = 0; m < moving.length; m++) {
        const i = moving[m];
        if (!active[i] || !(vx[i] || vy[i])) continue;
        const far = x[i] ** 2 + y[i] ** 2;
        if (far >= max(0, rail * FINE - reach) ** 2) {
          const t = contact(x[i], y[i], vx[i], vy[i], rail, true);
          if (t < time) { time = t; a = i; b = -1; kind = 'rail'; }
        }
        if (outside[i]) continue;
        if (until[i] < travel + 2 * reach) refresh(i, reach);
        const discs = nearby[i], pins = posts[i];
        for (let q = 0; q < discs.length; q++) {
          const j = discs[q];
          if (!active[j] || outside[j]) continue;
          const dx = x[i] - x[j], dy = y[i] - y[j];
          if (abs(dx) > wide * FINE + 2 * reach || abs(dy) > wide * FINE + 2 * reach) continue;
          const t = contact(dx, dy, vx[i] - vx[j], vy[i] - vy[j], wide);
          if (t < time) { time = t; a = i; b = j; kind = 'disc'; }
        }
        for (let q = 0; q < pins.length; q++) {
          const j = pins[q];
          const dx = x[i] - pegX[j], dy = y[i] - pegY[j];
          if (abs(dx) > post * FINE + reach || abs(dy) > post * FINE + reach) continue;
          const t = contact(dx, dy, vx[i], vy[i], post);
          if (t < time) { time = t; a = i; b = j; kind = 'peg'; }
        }
      }
      time = min(time, left);
      for (let m = 0; m < moving.length; m++) {
        const i = moving[m];
        x[i] += round(vx[i] * time / 256);
        y[i] += round(vy[i] * time / 256);
      }
      travel += 2 * Math.ceil(top * time / 256) + 4;
      left -= time;
      if (a < 0) break;
      if (kind === 'rail') {
        // The rail absorbs most of the blow. Limit recoil to the width of the trough.
        const len = isqrt(x[a] ** 2 + y[a] ** 2) || 1;
        const normal = max(0, round((x[a] * vx[a] + y[a] * vy[a]) / len));
        const recoil = min(round(normal / 5), isqrt(matte * (rail - gutter) * FINE));
        hit(a, b, kind, normal + recoil);
        bounced[a] = outside[a] = true;
        const tangent = round((x[a] * vy[a] - y[a] * vx[a]) / (4 * len));
        vx[a] = round((-recoil * x[a] - tangent * y[a]) / len);
        vy[a] = round((-recoil * y[a] + tangent * x[a]) / len);
        continue;
      }
      const pair = kind === 'disc';
      const dx = (pair ? x[b] : pegs[b].x * FINE) - x[a];
      const dy = (pair ? y[b] : pegs[b].y * FINE) - y[a];
      const len = isqrt(dx * dx + dy * dy) || 1;
      const u = vx[a] - (pair ? vx[b] : 0), v = vy[a] - (pair ? vy[b] : 0);
      const meet = max(1, round((dx * u + dy * v) / len));
      const push = round(meet * (pair ? 95 : 172) / 100);
      // Rim slip includes both spins. 2π * FINE / (256 * TICKS) ≈ 1/19.1.
      // A solid cylinder's angular response is twice its linear change at the rim.
      const slip = (dx * v - dy * u) / len + (spin[a] + (pair ? spin[b] : 0)) * radius / 19.1;
      const limit = floor(meet / (pair ? 18 : 8));
      const side = max(-limit, min(limit, round(slip / (pair ? 6 : 3))));
      const twist = round(side * 38.2 / radius);
      const px = round((push * dx - side * dy) / len), py = round((push * dy + side * dx) / len);
      vx[a] -= px;
      vy[a] -= py;
      spin[a] -= twist;
      if (pair) {
        vx[b] += px;
        vy[b] += py;
        spin[b] -= twist;
        if (!moving.includes(b)) moving.push(b);
      }
      hit(a, b, kind, push);
      top = max(top, abs(vx[a]) + abs(vy[a]), pair ? abs(vx[b]) + abs(vy[b]) : 0);
    }
    for (let m = moving.length - 1; m >= 0; m--) {
      const i = moving[m];
      const far = x[i] ** 2 + y[i] ** 2;
      if (far >= (gutter * FINE) ** 2) outside[i] = true;
      const speed = isqrt(vx[i] ** 2 + vy[i] ** 2);
      const slow = max(0, speed - (outside[i] ? matte : resistance(speed)) * STEP / 2);
      if (hole && !outside[i]) {
        over[i] = far < (hole.mouth * FINE) ** 2 ? over[i] + STEP : 0;
        // A slow disc loses support at the lip. Faster shots need time over the mouth.
        if (over[i] >= hole.dwell || (slow < 1500 && far < (hole.lip * FINE) ** 2)) {
          hit(i, -1, 'hole20', speed);
          active[i] = false;
        }
      }
      angle[i] += spin[i] * STEP;
      spin[i] = round(spin[i] * 63 / 64);
      watch?.(tick, i, x[i] / FINE, y[i] / FINE, round(angle[i] / TICKS) & 255);
      if (!slow || !active[i]) {
        vx[i] = vy[i] = spin[i] = 0;
        if (outside[i] && active[i]) {
          if (!bounced[i]) hit(i, -1, 'rail', speed);
          active[i] = false;
        }
        moving.splice(m, 1);
      } else {
        vx[i] = round(vx[i] * slow / speed);
        vy[i] = round(vy[i] * slow / speed);
      }
    }
  }
  return { tick, impacts, bodies: bodies.map((_, i) => ({
    x: round(x[i] / FINE) + 0, y: round(y[i] / FINE) + 0, vx: 0, vy: 0, spin: 0, active: active[i],
  })) };
}
export * from './codec.ts';
