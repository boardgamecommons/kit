// How a figure moves: one pose of about twenty numbers, a spring on each, and acts written as short lists of poses. Every figure is moved
// by the same numbers, so any figure can do any act.
import { motionOff, motionSpeed } from '../motion-setting.ts';
import { draw, type Make } from './draw.ts';

const REST = {
  /** Along the base, up, and lean. */
  x: 0, y: 0, rot: 0,
  /** Where the eyes go, -1 to 1, and how the upper part leans on its own. */
  lx: 0, tilt: 0,
  /** Penny's flipper: 12 hangs, 130 is up. */
  arm: 12,
  /** Eyes: open, lids curved in a smile, and one narrowed more than the other (-1 or 1). */
  eye: 1, happy: 0, ask: 0,
  /** The part that moves on this figure alone: a fan of cards, a flame, a spring. `trail` follows it a moment later. */
  fan: 0, trail: 0,
  /** How far the figure opens up, and how loud its player's voice is. */
  open: 0, voice: 0,
  sign: 0, tip: 0, near: 0,
};
export type Pose = typeof REST;
type Part = keyof Pose;
const PARTS = Object.keys(REST) as Part[];

/** `lean`, `step` and `gaze` go towards the target. The rest are for a figure whose front is on the left. */
export type Key = Partial<Pose> & { lean?: number; step?: number; gaze?: number };
interface Act {
  /** [seconds, pose]. A pose names only what changes; the rest returns to how the figure rests. */
  keys: [number, Key][];
  sign?: string;
  /** Which key is the act in one still pose, for players with motion off. */
  still: number;
}
export type Point = { x: number; y: number };

// Stiffness and damping. Eyes snap and weight swings; what trails settles last.
const FEEL: Partial<Record<Part, [number, number]>> = {
  x: [250, 26], y: [510, 34], rot: [190, 12], tilt: [210, 15], arm: [340, 21], eye: [1750, 74], happy: [900, 60], ask: [580, 44],
  fan: [262, 24], trail: [170, 21], open: [700, 44], voice: [780, 48], sign: [360, 20], tip: [120, 11],
};
const SNAPS: Part[] = ['eye', 'happy', 'open', 'voice', 'sign'];
const TURNS: Part[] = ['arm', 'rot', 'tilt', 'y'];

const beats = (times: number[], a: Key, b: Key): [number, Key][] => times.flatMap((t): [number, Key][] => [[t, a], [t + .15, b]]);

// The pieces have no hands, so each act is a rhythm of weight, eyes and the figure's own moving part, and the sign says which it is.
export const ACTS = {
  wave: { sign: 'wave', still: 1, keys: [[0, { arm: 70, rot: 4, fan: -.2 }], ...beats([.14, .46, .78], { arm: 128, rot: -9, tilt: -7, fan: 1, happy: 1 }, { arm: 66, rot: 6, tilt: 3, fan: -.1, happy: 1 }), [1.2, {}]] },
  clap: { sign: 'clap', still: 1, keys: [[0, { fan: -.32 }], ...beats([.12, .42, .72], { fan: .86, rot: -5, arm: 60, y: -5, happy: 1 }, { fan: -.19, arm: 8, happy: 1 }), [1.05, {}]] },
  laugh: { sign: 'laugh', still: 1, keys: [[0, { tilt: 5, fan: -.2, happy: 1 }], ...beats([.12, .4, .68, .96], { y: -8, tilt: 9, rot: 3, fan: .7, open: 1, arm: 34, happy: 1 }, { tilt: 5, rot: -2, fan: .1, open: .3, arm: 20, happy: 1 }), [1.26, {}]] },
  shrug: { sign: 'shrug', still: 1, keys: [[0, { fan: -.15 }], [.19, { rot: 8, tilt: 9, fan: .75, eye: .73, ask: 1, arm: 62 }], [.74, { rot: 6, tilt: 7, fan: .6, eye: .8, ask: 1, arm: 50 }], [.95, {}]] },
  suspicious: { sign: 'suspicious', still: 3, keys: [[0, { lx: -.95, eye: .87 }], [.24, { lx: .94, rot: -2, tilt: 2, fan: -.34 }], [.43, { lx: .9, tilt: -4, rot: -3, eye: .85, fan: .09 }], [.6, { lx: .85, eye: .62, ask: -1, tilt: -8, rot: -5, fan: .78, near: .56 }], [1.1, { lx: .6, eye: .7, ask: -.68, tilt: -6, rot: -3, fan: .57, near: .3 }], [1.37, {}]] },
  'thumbs-up': { sign: 'thumbs-up', still: 1, keys: [[0, { rot: 5, tilt: 3, fan: -.4 }], [.16, { y: -14, rot: -8, tilt: -8, fan: 1, arm: 112, happy: 1 }], [.36, { rot: -6, tilt: -6, fan: .9, arm: 108, happy: 1 }], [1.05, { rot: -5, fan: .8, arm: 104, happy: 1 }], [1.25, {}]] },
  alert: { sign: 'alert', still: 1, keys: [[0, { fan: -.5, eye: 1.12, rot: 3 }], [.1, { y: -20, fan: 1.2, open: .8, arm: 128, eye: 1.12 }], [.34, { fan: 1, open: .7, arm: 116, eye: 1.12, near: .75 }], [1.1, {}]] },
  knock: { sign: 'knock', still: 1, keys: [...beats([0, .28, .56], { rot: 6, fan: .47, y: -4 }, { rot: -8, tilt: -5, fan: -.3 }), [.85, {}]] },
  point: { still: 1, keys: [[0, { lean: -4, fan: -.2 }], [.14, { lean: 12, step: 6, gaze: 1, fan: .8, arm: 90, near: .75 }], [1.05, { lean: 11, step: 5, gaze: 1, fan: .7, arm: 90, near: .75 }], [1.25, {}]] },
  wobble: { still: 0, keys: [[0, { rot: 20, x: 3, fan: .8, eye: 1.12 }], [.17, { rot: -20, x: -3, fan: -.5, eye: 1.12 }], [.36, { rot: 13, fan: .5, eye: 1.1 }], [.55, { rot: -7, fan: -.2 }], [.8, {}]] },
  'high-five': { still: 1, keys: [[0, { lean: -7, step: -3, gaze: 1, fan: -.4 }], [.22, { lean: 18, step: 7, gaze: 1, y: -14, fan: 1.1, arm: 140, happy: 1 }], [.48, { lean: 9, step: 4, gaze: 1, fan: .8, arm: 110, happy: 1 }], [.75, { lean: 2, fan: .3, happy: 1 }], [1.1, {}]] },
  play: { still: 1, keys: [[0, { lean: -5, fan: -.38, gaze: 1 }], [.16, { lean: 14, step: 5, gaze: 1, fan: .86, arm: 48 }], [.44, {}]] },
  win: { sign: 'win', still: 1, keys: [] },
  lose: { still: 3, keys: [[0, { eye: 1.12, tilt: 1, fan: .3, rot: 2.2, open: .11 }], [.24, { eye: 1.09, tilt: 2, fan: .18, rot: 1.2 }], [.41, { eye: 0, tilt: -3, rot: -2, fan: -.2 }], [.61, { tilt: -10, rot: -7.5, fan: -.94, eye: .45, arm: 0 }], [1.13, { tilt: -7, rot: -5, fan: -.78, eye: .59, arm: 3 }], [1.48, { lx: -.64, tilt: -3, rot: -2, fan: -.16, eye: .86 }], [1.76, {}]] },
} satisfies Record<string, Act>;
export type ActId = keyof typeof ACTS;

/** What a figure shows while nothing happens. Each is a fact the room knows; none is a guess at what a player feels or does. */
const STATES = {
  here: {},
  turn: { fan: .25, near: .7 },
  away: { eye: 0, tilt: 9, rot: 4, fan: -.6, sign: 1 },
  offline: { tip: 1, eye: 0, fan: -.5 },
} satisfies Record<string, Partial<Pose>>;
export type FigureState = keyof typeof STATES;

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const f = (n: number) => Math.round(n * 100) / 100;
/** How long a still pose stays when motion is off. */
const HELD = 1400;

// One loop moves every figure on the page, and it stops once they have all settled.
const live = new Set<Figure>();
let timer = 0;
let last = 0;
function wake() {
  if (timer) return;
  last = performance.now();
  timer = requestAnimationFrame(tick);
}
function tick(now: number) {
  timer = 0;
  const dt = Math.min(.034, (now - last) / 1000) * motionSpeed();
  last = now;
  let busy = false;
  for (const figure of live) busy = figure.step(dt) || busy;
  if (busy) timer = requestAnimationFrame(tick);
}

export class Figure {
  readonly svg: SVGSVGElement;
  private readonly host: HTMLElement;
  private readonly make: Make;
  private readonly part: Record<string, SVGElement> = {};
  private readonly now: Pose = { ...REST };
  private readonly speed: Pose = { ...REST };
  private goal: Pose = { ...REST };
  private state: FigureState = 'here';
  private gaze = 0;
  /** -1 when its front is turned to the right: its own left is then the page's right. */
  private readonly way: 1 | -1;
  private level = 0;
  private act: { left: [number, Pose][]; at: number } | null = null;
  private held: ReturnType<typeof setTimeout> | undefined;
  private nap: ReturnType<typeof setTimeout> | undefined;
  private nod: ReturnType<typeof setTimeout> | undefined;

  constructor(host: HTMLElement, make: Make, look: { seat: number; bot: boolean; flip?: boolean }) {
    this.host = host;
    this.make = make;
    this.way = look.flip ? -1 : 1;
    host.innerHTML = draw(make, look);
    this.svg = host.firstElementChild as SVGSVGElement;
    for (const n of this.svg.querySelectorAll<SVGElement>('[data-p]')) this.part[n.dataset.p!] = n;
    live.add(this);
    this.set('here');
    this.jump();
    this.blinkLater();
  }

  remove(): void {
    live.delete(this);
    for (const t of [this.held, this.nap, this.nod]) clearTimeout(t);
    this.host.textContent = '';
  }

  set(state: FigureState): void {
    this.state = state;
    this.svg.dataset.state = state;
    this.rest();
  }

  /** Turns the eyes to a point on the page, or straight ahead. */
  look(at: Point | null): void {
    this.gaze = at ? this.aim(at) : 0;
    this.rest();
  }

  /** How loud this player's own voice is right now, 0 to 1. Only for sound that is really playing. */
  talk(level: number): void {
    this.level = level > 0 && motionOff() ? .6 : clamp(level, 0, 1);
    this.svg.toggleAttribute('data-talk', level > 0);
    this.rest();
  }

  perform(id: ActId, { towards }: { towards?: Point } = {}): void {
    if (this.state === 'offline') return;
    const act: Act = ACTS[id];
    // Its own win, with its eyes shut in a smile through the best of it.
    const keys = id === 'win' ? this.make.win.map(([t, key], i): [number, Key] => [t, i === 1 || i === 2 ? { happy: 1, arm: 52, ...key } : key]) : act.keys;
    const aim = towards ? this.aim(towards) : -1;
    const poses = keys.map(([t, key]): [number, Pose] => [t, this.pose(key, aim, act.sign !== undefined)]);
    clearTimeout(this.held);
    this.sign(act.sign ?? null);
    if (motionOff()) {
      this.act = { left: [], at: 0 };
      this.goal = { ...poses[act.still][1], y: 0 };
      this.jump();
      this.held = setTimeout(() => this.settle(), HELD);
      return;
    }
    this.act = { left: poses, at: 0 };
    wake();
  }

  /** Moves on by `dt` seconds. False once nothing is left to move. */
  step(dt: number): boolean {
    if (motionOff()) {
      // Motion was turned off part-way through.
      if (this.act?.left.length) this.settle();
      else this.jump();
      return false;
    }
    const act = this.act;
    if (act) {
      act.at += dt;
      while (act.left.length && act.left[0][0] <= act.at) this.goal = act.left.shift()![1];
      if (!act.left.length) this.settle();
    }
    let moving = this.act !== null;
    for (const k of PARTS) {
      const goal = k === 'trail' ? this.now.fan : this.goal[k];
      let [s, c] = FEEL[k] ?? [260, 22];
      const own = this.make.feel;
      if (own && !SNAPS.includes(k)) [s, c] = [s * own[0], c * own[1] * Math.sqrt(own[0])];
      // Small steps, or a lid's stiff spring overshoots when a slow phone drops a frame.
      const n = Math.max(1, Math.ceil(dt * 120));
      for (let i = 0; i < n; i++) {
        this.speed[k] += ((goal - this.now[k]) * s - this.speed[k] * c) * (dt / n);
        this.now[k] += this.speed[k] * (dt / n);
      }
      const fine = TURNS.includes(k) ? .05 : .002;
      if (Math.abs(goal - this.now[k]) > fine || Math.abs(this.speed[k]) > fine * 12) moving = true;
      else [this.now[k], this.speed[k]] = [goal, 0];
    }
    this.paint();
    return moving;
  }

  private resting(): Pose {
    return { ...REST, lx: this.gaze, ...STATES[this.state], voice: this.level };
  }

  /** Back to rest, unless an act is under way: that ends at rest by itself. */
  private rest(): void {
    if (this.act) return;
    this.goal = this.resting();
    this.sign(this.state === 'away' ? 'away' : null);
    if (motionOff()) this.jump();
    else wake();
  }

  private settle(): void {
    this.act = null;
    this.rest();
  }

  private jump(): void {
    this.goal.trail = this.goal.fan;
    for (const k of PARTS) [this.now[k], this.speed[k]] = [this.goal[k], 0];
    this.paint();
  }

  private sign(name: string | null): void {
    for (const s of this.svg.querySelectorAll<SVGElement>('[data-sign]')) s.style.display = s.dataset.sign === name ? '' : 'none';
  }

  /** How far to its own right a point on the page is, -1 to 1. */
  private aim(at: Point): number {
    const r = this.host.getBoundingClientRect();
    const [x, y] = [at.x - (r.left + r.width / 2), at.y - (r.top + r.height * .45)];
    return this.way * clamp(x / Math.max(Math.hypot(x, y), r.width * .9, 1) * 1.1, -1, 1);
  }

  private pose({ lean, step, gaze, ...key }: Key, aim: number, sign: boolean): Pose {
    const out: Pose = { ...this.resting(), ...key };
    if (sign) out.sign = Object.keys(key).length ? 1 : 0;
    const side = aim < 0 ? -1 : 1;
    if (lean !== undefined) out.rot = side * lean;
    if (step !== undefined) out.x = side * step;
    if (gaze !== undefined) out.lx = aim * gaze;
    return out;
  }

  /** A blink every few seconds, now and then a glance, and once in a while its own small habit, so a waiting table looks awake. They come by
   * chance on each device and mean nothing about the player. None of it with motion off. */
  private blinkLater(): void {
    this.nap = setTimeout(() => {
      this.blinkLater();
      if (motionOff() || document.hidden || this.act || this.state === 'away' || this.state === 'offline') return;
      const chance = Math.random();
      if (chance < .07) {
        this.act = { left: this.make.idle.map(([t, key]) => [t, this.pose(key, 0, false)]), at: 0 };
        wake();
        return;
      }
      this.goal = { ...this.goal, eye: 0 };
      wake();
      this.nod = setTimeout(() => {
        this.rest();
        if (chance > .35 || this.act) return;
        this.goal = { ...this.goal, lx: this.gaze * .3 + (Math.random() - .5) * 1.1, tilt: (Math.random() - .5) * 7, fan: this.goal.fan + .22 };
        this.nod = setTimeout(() => this.rest(), 900);
      }, 95);
    }, 1800 + Math.random() * 3600);
  }

  private paint(): void {
    const m = this.make;
    const v = this.now;
    // Cut wood does not bend: it hops low, rocks a little over the edge of its foot, and rolls if it has wheels.
    const most = m.rolls ? 3 : 11;
    const p: Pose = {
      ...v,
      x: clamp(v.x - (m.rolls ? v.voice * 1.85 : 0), -7, 7),
      y: clamp(v.y * .55, -8, 0),
      rot: clamp((v.rot + v.tilt * .34) * .55 - v.voice * .95, -most, most),
      tilt: clamp(v.tilt, -16, 16),
      lx: clamp(v.lx, -1, 1),
      eye: clamp(v.eye, 0, 1.12),
      fan: clamp(v.fan + v.voice * .13, -1.03, 1.27),
      trail: clamp(v.trail, -1.05, 1.27),
      open: clamp(Math.max(v.open, v.voice * .94), 0, 1),
    };
    const T = (part: string, transform: string) => this.part[part]?.setAttribute('transform', transform);
    T('root', `translate(${f(p.x)} ${f(p.y)}) rotate(${f(p.rot)} ${Math.sign(p.rot) * m.foot} 0) scale(${f(1 + p.near * .05)})`);
    // Laid on its side, where it stood.
    T('tip', `translate(${f(-p.tip * (m.height / 2 + 20))} ${f(-p.tip * 24)}) rotate(${f(p.tip * 82)} 24 6)`);
    T('shade', `translate(${f(this.way * p.x * .8)} 0) scale(${f(1 + p.y * .012)})`);
    T('sign', `scale(${f(Math.max(0, p.sign))})`);
    T('eyes', `translate(${f(p.lx * 2)} 0)`);
    for (const [eye, lid, side] of [['eyeL', 'lidL', -1], ['eyeR', 'lidR', 1]] as const) {
      const wide = p.happy > .45 ? 0 : p.eye * (1 - Math.max(0, side * p.ask) * .44);
      const shut = clamp((.34 - wide) / .19, 0, 1);
      const ink = Math.min(1, (1 - shut) * 2);
      const line = Math.min(1, shut * 1.7);
      T(eye, `scale(${f(ink)} ${f(Math.max(.31, wide) * ink)})`);
      T(lid, `scale(${f(line)} ${f(p.happy > .45 ? -line : line)})`);
    }
    m.pose(p, T, f);
  }
}
