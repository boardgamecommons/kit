// How a figure moves: one pose of about twenty numbers, a spring on each, and acts written as short lists of poses. Every figure is moved
// by the same numbers, so any figure can do any act.
import { motionOff, motionSpeed } from '../paint.ts';
import { draw, type Make } from './draw.ts';

const REST = {
  /** Up, lean, squash. */
  y: 0, rot: 0, sq: 0,
  /** Where the face turns, -1 to 1. */
  lx: 0, ly: 0, tilt: 0,
  /** Arms: 0 hangs, 90 is out, 180 is up. */
  al: 12, ar: 12,
  eye: 1, happy: 0, brow: 0, frown: 0, open: 0, smile: .5,
  /** Whatever this figure raises when it is pleased and drops when it is not: a plume, horns, a scarf. */
  fan: 0,
  sign: 0, tip: 0, near: 0,
};
export type Pose = typeof REST;
type Part = keyof Pose;
const PARTS = Object.keys(REST) as Part[];

/** `reach` and `high` raise the arm nearer the target; `lean` leans that way. */
type Key = Partial<Pose> & { reach?: number; high?: number; lean?: number };
interface Act {
  /** [seconds, pose]. A pose names only what changes; the rest returns to how the figure rests. */
  keys: [number, Key][];
  sign?: string;
  /** Which key is the act in one still pose, for players with motion off. */
  still: number;
}
export type Point = { x: number; y: number };

// Stiffness and damping. Eyes and mouth snap; bodies swing.
const FEEL: Partial<Record<Part, [number, number]>> = {
  eye: [900, 52], happy: [900, 60], open: [700, 44], smile: [420, 36], brow: [420, 34], frown: [420, 34], al: [340, 21], ar: [340, 21],
  y: [420, 24], sq: [380, 15], rot: [190, 12], tilt: [210, 15], fan: [230, 13], sign: [360, 20], tip: [120, 11],
};
const SNAPS: Part[] = ['eye', 'happy', 'open', 'sign'];
const TURNS: Part[] = ['al', 'ar', 'rot', 'tilt', 'y'];

const beats = (times: number[], a: Key, b: Key): [number, Key][] => times.flatMap((t): [number, Key][] => [[t, a], [t + .14, b]]);
const HIGH = { ar: 166, tilt: 9, happy: 1, smile: 1, fan: .5 };
const LOW = { ar: 118, tilt: 7, happy: 1, smile: 1, fan: .5 };
const UP = { ar: 52, ly: .5, rot: 4 };
const DOWN = { ar: -14, ly: .8, sq: -.05, rot: 7 };

export const ACTS = {
  wave: { sign: 'wave', still: 1, keys: [[0, LOW], [.18, HIGH], [.36, LOW], [.54, HIGH], [.72, LOW], [.9, HIGH], [1.15, {}]] },
  clap: { sign: 'clap', still: 1, keys: [[0, { al: -20, ar: -20, smile: 1 }], ...beats([.16, .44, .72, 1], { al: -66, ar: -66, sq: -.05, happy: 1, smile: 1, open: .35 }, { al: -22, ar: -22, y: -3, happy: 1, smile: 1, open: .35 }), [1.3, {}]] },
  laugh: { sign: 'laugh', still: 1, keys: [[0, { tilt: -10, happy: 1, open: .5, smile: 1 }], ...beats([.12, .4, .68, .96], { tilt: -13, ly: -.7, happy: 1, open: 1, smile: 1, sq: .09, al: 34, ar: 34, fan: .7 }, { tilt: -9, ly: -.5, happy: 1, open: .7, smile: 1, sq: -.06, al: 24, ar: 24, fan: .4 }), [1.26, {}]] },
  shrug: { sign: 'shrug', still: 0, keys: [[0, { al: 82, ar: 82, sq: .07, tilt: 13, brow: 1, smile: -.35, ly: -.5, fan: .3 }], [.95, { al: 74, ar: 74, sq: .02, tilt: 11, brow: 1, smile: -.35 }], [1.15, {}]] },
  suspicious: { sign: 'suspicious', still: 0, keys: [[0, { eye: .42, frown: 1, lx: -1, smile: -.3, near: 1, rot: -5, fan: -.3 }], [.6, { eye: .36, frown: 1, lx: 1, smile: -.3, near: 1, rot: 5, fan: -.3 }], [1.3, {}]] },
  'thumbs-up': { sign: 'thumbs-up', still: 1, keys: [[0, { ar: 60, sq: -.07 }], [.14, { ar: 112, sq: .05, tilt: 6, smile: 1, happy: 1, fan: .4 }], [1.05, { ar: 108, tilt: 5, smile: 1, happy: 1 }], [1.25, {}]] },
  alert: { sign: 'alert', still: 1, keys: [[0, { sq: -.14, eye: 1.1 }], [.1, { y: -20, sq: .1, al: 128, ar: 128, eye: 1.32, brow: 1.4, open: .8, smile: -.1, fan: 1 }], [.34, { al: 116, ar: 116, eye: 1.32, brow: 1.4, open: .7, smile: -.1, fan: 1 }], [1.1, {}]] },
  knock: { sign: 'knock', still: 0, keys: [[0, UP], [.16, DOWN], [.3, UP], [.44, DOWN], [.58, UP], [.72, DOWN], [.95, {}]] },
  point: { still: 1, keys: [[0, { reach: .4, sq: -.05 }], [.14, { reach: 1, near: 1, brow: .5, smile: .7 }], [1.05, { reach: 1, near: 1, brow: .5, smile: .7 }], [1.25, {}]] },
  wobble: { still: 0, keys: [[0, { rot: 17, al: 78, ar: 40, eye: 1.25, brow: 1.2, open: .5, smile: 0, fan: .8 }], [.17, { rot: -15, al: 40, ar: 78, eye: 1.25, brow: 1.2, open: .5, smile: 0, fan: .8 }], [.36, { rot: 10, al: 70, ar: 44, eye: 1.2, brow: 1, open: .4, smile: 0 }], [.55, { rot: -6, eye: 1.1, brow: .6 }], [.8, {}]] },
  'high-five': { still: 2, keys: [[0, { high: .6, sq: -.08 }], [.16, { high: .8, smile: 1, brow: .6 }], [.5, { high: 1.15, lean: 1, y: -9, happy: 1, smile: 1, open: .5, fan: 1 }], [.72, { high: .9, happy: 1, smile: 1, open: .4, fan: .8 }], [1.2, {}]] },
  play: { still: 1, keys: [[0, { reach: -.25, sq: -.06, ly: .5 }], [.16, { reach: .9, lean: 1, ly: .8, near: .6, smile: .7 }], [.42, { reach: .7, ly: .8 }], [.62, {}]] },
  win: { sign: 'win', still: 5, keys: [[0, { sq: -.2, al: 20, ar: 20, smile: 1 }], [.13, { y: -34, sq: .13, al: 140, ar: 140, happy: 1, smile: 1, open: .9, fan: 1.15 }], [.36, { sq: -.12, al: 130, ar: 130, happy: 1, smile: 1, open: .9, fan: 1 }], [.5, { y: -24, sq: .1, al: 142, ar: 142, happy: 1, smile: 1, open: .9, fan: 1.15, tilt: 8 }], [.7, { sq: -.08, al: 136, ar: 136, happy: 1, smile: 1, open: .7, fan: 1 }], [.9, { al: 136, ar: 136, happy: 1, smile: 1, open: .6, fan: 1 }], [1.45, {}]] },
  lose: { still: 1, keys: [[0, { sq: .06, eye: 1.15, brow: .8, smile: -.2 }], [.22, { sq: -.13, tilt: 10, ly: 1, al: 2, ar: 2, eye: .5, brow: 1.1, smile: -1, fan: -1 }], [1.4, {}]] },
} satisfies Record<string, Act>;
export type ActId = keyof typeof ACTS;

/** What a figure shows while nothing happens. Each is a fact the room knows; none is a guess at what a player feels or does. */
const STATES = {
  here: {},
  turn: { sq: .035, fan: .45, ly: .45, brow: .4, smile: .75 },
  away: { eye: .04, tilt: 9, ly: .75, sq: -.06, fan: -.6, smile: .1, sign: 1 },
  offline: { tip: 1, eye: .04, fan: -.5, smile: -.1, al: 40, ar: 6 },
} satisfies Record<string, Partial<Pose>>;
export type FigureState = keyof typeof STATES;

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const f = (n: number) => Math.round(n * 100) / 100;
/** How long a still pose stays when motion is off. */
const HELD = 1400;
/** How many seconds an engine shakes as its turn starts. A long think must not keep a phone drawing. */
const SHAKES = 3;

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
  private gaze: Point = { x: 0, y: 0 };
  private level = 0;
  private shaken = 0;
  private act: { left: [number, Pose][]; at: number } | null = null;
  private painted = 0;
  private held: ReturnType<typeof setTimeout> | undefined;
  private nap: ReturnType<typeof setTimeout> | undefined;
  private nod: ReturnType<typeof setTimeout> | undefined;

  constructor(host: HTMLElement, make: Make, look: { seat: number; bot: boolean }) {
    this.host = host;
    this.make = make;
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
    if (state !== this.state) this.shaken = 0;
    this.state = state;
    this.svg.dataset.state = state;
    this.rest();
  }

  /** Turns the face to a point on the page, or straight ahead. */
  look(at: Point | null): void {
    const a = at ? this.aim(at) : { x: 0, y: 0 };
    this.gaze = { x: clamp(a.x * 1.1, -1, 1), y: clamp(a.y, -.8, .9) };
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
    const a = towards ? this.aim(towards) : { x: 0, y: 1 };
    const poses = act.keys.map(([t, key]): [number, Pose] => [t, this.pose(key, a, act.sign !== undefined)]);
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
    if (this.shaking()) this.shaken += dt;
    const act = this.act;
    if (act) {
      act.at += dt;
      while (act.left.length && act.left[0][0] <= act.at) this.goal = act.left.shift()![1];
      if (!act.left.length) this.settle();
    }
    let moving = this.act !== null || this.shaking();
    for (const k of PARTS) {
      let [s, c] = FEEL[k] ?? [260, 22];
      const own = this.make.feel;
      if (own && !SNAPS.includes(k)) [s, c] = [s * own[0], c * own[1] * Math.sqrt(own[0])];
      for (let i = 0; i < 2; i++) {
        this.speed[k] += ((this.goal[k] - this.now[k]) * s - this.speed[k] * c) * (dt / 2);
        this.now[k] += this.speed[k] * (dt / 2);
      }
      const fine = TURNS.includes(k) ? .05 : .002;
      if (Math.abs(this.goal[k] - this.now[k]) > fine || Math.abs(this.speed[k]) > fine * 12) moving = true;
      else [this.now[k], this.speed[k]] = [this.goal[k], 0];
    }
    this.paint();
    return moving;
  }

  private shaking(): boolean {
    return Boolean(this.make.buzz) && this.state === 'turn' && this.shaken < SHAKES && !document.hidden;
  }

  private resting(): Pose {
    const talk = this.level ? { open: this.level, smile: .7, sq: this.level * .04, ly: this.gaze.y - this.level * .15 } : {};
    return { ...REST, lx: this.gaze.x, ly: this.gaze.y, ...STATES[this.state], ...talk };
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
    for (const k of PARTS) [this.now[k], this.speed[k]] = [this.goal[k], 0];
    this.paint();
  }

  private sign(name: string | null): void {
    for (const s of this.svg.querySelectorAll<SVGElement>('[data-sign]')) s.style.display = s.dataset.sign === name ? '' : 'none';
  }

  private aim(at: Point): Point {
    const r = this.host.getBoundingClientRect();
    const [x, y] = [at.x - (r.left + r.width / 2), at.y - (r.top + r.height * .45)];
    const far = Math.hypot(x, y) || 1;
    const k = Math.min(1, far / (r.width * .9 || 1)) / far;
    return { x: x * k, y: y * k };
  }

  private pose({ reach, high, lean, ...key }: Key, a: Point, sign: boolean): Pose {
    const out: Pose = { ...this.resting(), ...key };
    if (sign) out.sign = Object.keys(key).length ? 1 : 0;
    const arm = a.x >= 0 ? 'ar' : 'al';
    const way = a.x >= 0 ? 1 : -1;
    if (reach !== undefined) {
      const angle = (Math.atan2(Math.abs(a.x), a.y || .001) * 180) / Math.PI;
      out[arm] = 12 + (angle - 12) * reach;
      [out.lx, out.ly] = [a.x, key.ly ?? a.y * .8];
      if (reach > .5) out.rot = way * 9 * Math.abs(a.x);
    }
    if (high !== undefined) {
      out[arm] = 128 * high;
      out.lx = a.x;
      out.rot = lean ? way * 11 : 0;
    }
    return out;
  }

  /** A blink every few seconds, and now and then a glance, so a waiting table looks awake. None of it with motion off. */
  private blinkLater(): void {
    this.nap = setTimeout(() => {
      this.blinkLater();
      if (motionOff() || document.hidden || this.act || this.state === 'away' || this.state === 'offline') return;
      this.goal = { ...this.goal, eye: 0 };
      wake();
      const glance = Math.random() > .62;
      this.nod = setTimeout(() => {
        this.rest();
        if (!glance || this.act) return;
        this.goal = { ...this.goal, lx: this.gaze.x * .3 + (Math.random() - .5) * 1.1, tilt: (Math.random() - .5) * 9, sq: .03, fan: this.goal.fan + .22 };
        this.nod = setTimeout(() => this.rest(), 900);
      }, 95);
    }, 1800 + Math.random() * 3600);
  }

  private paint(): void {
    const m = this.make;
    let p = this.now;
    if (m.steps && !motionOff()) {
      const now = performance.now();
      if (this.act && now - this.painted < 1000 / m.steps) return;
      this.painted = now;
      const to = (v: number, n: number) => Math.round(v / n) * n;
      p = { ...p, y: to(p.y, 6.4), rot: to(p.rot, 7.5), tilt: 0, lx: to(p.lx, .5), ly: to(p.ly, .5), al: to(p.al, 45), ar: to(p.ar, 45), sq: to(p.sq, .08) };
    }
    if (m.stiff) p = { ...p, sq: 0, y: p.y - Math.abs(p.sq) * 14 };
    if (this.shaking() && !motionOff()) p = { ...p, y: p.y + Math.sin(performance.now() / 14) * .8 };
    const T = (part: string, transform: string) => this.part[part]?.setAttribute('transform', transform);
    const near = 1 + p.near * .05;
    T('root', `translate(0 ${f(p.y)}) rotate(${f(p.rot)})`);
    T('tip', `rotate(${f(p.tip * 82)} 24 6)`);
    T('squash', `scale(${f((1 - p.sq * .75) * near)} ${f((1 + p.sq) * near)})`);
    T('shade', `scale(${f(1 + p.y * .008)} 1)`);
    T('head', `translate(${f(m.head[0] + p.lx * 3)} ${f(m.head[1] + p.ly * 3)}) rotate(${f(p.tilt)})`);
    T('behind', `translate(${f(-p.lx * m.turn * .55)} ${f(-p.ly * m.turn * .35)})`);
    T('face', `translate(${f(p.lx * m.turn)} ${f(p.ly * m.turn * .7)}) scale(${f(1 - Math.abs(p.lx) * .09)} 1)`);
    T('nose', `translate(${f(p.lx * m.turn * .75)} ${f(p.ly * m.turn * .45)})`);
    T('armR', `translate(${m.arm[0]} ${m.arm[1]}) rotate(${f(-p.ar)})`);
    T('armL', `translate(${-m.arm[0]} ${m.arm[1]}) scale(-1 1) rotate(${f(-p.al)})`);
    T('sign', `translate(${m.sign[0]} ${m.sign[1]}) scale(${f(Math.max(0, p.sign))})`);
    this.face(p, T);
    m.pose?.(p, T, f);
  }

  private face(p: Pose, T: (part: string, transform: string) => void): void {
    const { part } = this;
    const happy = p.happy > .5;
    const at = (name: string) => [Number(part[name]?.dataset.x), Number(part[name]?.dataset.y)];
    for (const eye of ['eyeL', 'eyeR']) {
      const [x, y] = at(eye);
      T(eye, `translate(${x} ${y}) scale(1 ${f(Math.max(.07, p.eye))})`);
      if (part[eye]) part[eye].style.display = happy ? 'none' : '';
    }
    if (part.smiles) part.smiles.style.display = happy ? '' : 'none';
    if (part.brows) part.brows.style.opacity = String(f(clamp(Math.abs(p.brow) + p.frown, 0, 1)));
    for (const [brow, way] of [['browL', -1], ['browR', 1]] as const) {
      const [x, y] = at(brow);
      T(brow, `translate(${x} ${f(y - p.brow * 4 + p.frown * 4)}) rotate(${f(way * (p.brow * 14 - p.frown * 24))})`);
    }
    const w = this.make.lip ?? 6;
    const curve = p.smile * 4.6;
    const open = clamp(p.open, 0, 1.1) * 13;
    const [end, side] = [f(-curve * .35), f(curve * .8 + open)];
    part.mouth?.setAttribute('d', `M${-w} ${end}Q0 ${f(curve * .9)} ${w} ${end}Q${f(w * .8)} ${side} 0 ${f(curve * .55 + open)}Q${f(-w * .8)} ${side} ${-w} ${end}Z`);
  }
}
