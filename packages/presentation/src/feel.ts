// What a hand feels and hears. The table names the moment ('tick', 'land') and this file alone knows the sound and the milliseconds, so
// every game answers a finger the same way. Many players never feel the vibration: Firefox on Android and every iPhone browser have none.
// A moment therefore always has a sound and a movement too, and never tells a player anything by vibration alone.
import { Howler } from 'howler';
import { impact } from './impact.ts';
import type { Landing } from './motion.ts';
import { RAP_MS, pulses, type Moment, type Stuff } from './pulses.ts';
import { isMuted, sound } from './sound.ts';

let hiss: AudioBuffer | null = null;

/** Paper: a band of noise that fades. */
function brush(a: AudioContext, at: number, ms: number, hz: number, q: number, gain: number): void {
  if (!hiss) {
    hiss = a.createBuffer(1, a.sampleRate / 4, a.sampleRate);
    const d = hiss.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  const [src, filter] = [a.createBufferSource(), a.createBiquadFilter()];
  src.buffer = hiss;
  [filter.type, filter.frequency.value, filter.Q.value] = ['bandpass', hz, q];
  src.connect(filter).connect(fade(a, at, ms, gain));
  src.start(at);
  src.stop(at + ms / 1000);
}

/** Wood or stone: a tone that drops as it fades. */
function knock(a: AudioContext, at: number, ms: number, hz: number, gain: number): void {
  const osc = a.createOscillator();
  osc.frequency.setValueAtTime(hz, at);
  osc.frequency.exponentialRampToValueAtTime(hz * 0.72, at + ms / 1000);
  osc.connect(fade(a, at, ms, gain));
  osc.start(at);
  osc.stop(at + ms / 1000);
}

function fade(a: AudioContext, at: number, ms: number, gain: number): GainNode {
  const g = a.createGain();
  g.gain.setValueAtTime(gain, at);
  g.gain.exponentialRampToValueAtTime(0.0001, at + ms / 1000);
  // Howler's own output, so mute covers these too.
  g.connect(Howler.masterGain);
  return g;
}

/** Recorded sounds for one kind of piece. A moment with several plays them in turn, so no two pieces land alike. */
export type Recorded = Partial<Record<Moment, readonly string[]>>;
const recordings = new Map<Stuff | 'dice', Recorded>();
const turns = new Map<string, number>();

/** Gives a kind of piece, or the dice, recorded sounds in place of the built-in ones. Card samples load on first input and the others on page load. Until then,
 * or if they never come, the built-in ones play: `recorded('wood', () => import('@boardgamecommons/presentation/recorded/wood'))`. */
export function recorded(of: Stuff | 'dice', load: () => Promise<{ default: Recorded }>): void {
  const fetch = () =>
    load().then(
      ({ default: set }) => {
        // Howler decodes each now, so the first piece down is not late.
        for (const src of Object.values(set).flat()) sound(src);
        recordings.set(of, set);
      },
      () => {},
    );
  // Keep samples out of the initial table download. The synthesised first touch unlocks audio.
  if (of === 'card') {
    const first = () => {
      removeEventListener('pointerdown', first);
      removeEventListener('keydown', first);
      void fetch();
    };
    addEventListener('pointerdown', first);
    addEventListener('keydown', first);
  } else if (document.readyState === 'complete') void fetch();
  else addEventListener('load', () => void fetch(), { once: true });
}

/** How loud a recording plays, beside the built-in sounds. A tick is a hint, and a gather goes on for longer. */
const LOUD: Partial<Record<Moment, number>> = { lift: 0.35, tick: 0.12, gather: 0.5, roll: 0.75 };

/** Plays the recording for a moment. False when there is none yet. */
function replay(m: Moment, of: Stuff, hard: number): boolean {
  const kind = m === 'roll' ? 'dice' : of;
  const takes = recordings.get(kind)?.[m];
  if (!takes?.length) return false;
  const key = `${kind}:${m}`;
  const n = turns.get(key) ?? 0;
  turns.set(key, n + 1);
  const h = sound(takes[n % takes.length]);
  if (h.state() !== 'loaded') return false;
  const id = h.play();
  h.volume(Math.min(1, (LOUD[m] ?? 0.7) * hard), id);
  h.rate(0.96 + Math.random() * 0.08 + (hard - 1) * 0.12, id);
  return true;
}

function hear(m: Moment, of: Stuff, hard: number): void {
  if (isMuted()) return;
  if (replay(m, of, hard)) return;
  // Howler makes its audio context with the first sound, and starts it on the player's first touch.
  sound();
  const a = Howler.ctx;
  if (a?.state !== 'running') return;
  const t = a.currentTime;
  if (m === 'refuse') return knock(a, t, 70, 150, 0.22), knock(a, t + 0.09, 80, 125, 0.22);
  if (m === 'gather') return [0, 0.05, 0.1].forEach((d) => brush(a, t + d, 70, 1500, 0.8, 0.12));
  // Knuckles on a wooden table; somebody else's come from further off. A wave is a sleeve going past, twice.
  if (m === 'knock' || m === 'their-knock') {
    const near = m === 'knock' ? 1 : 0.6;
    for (const at of [t, t + RAP_MS / 1000]) knock(a, at, 90, 190, 0.34 * near), knock(a, at, 28, 720, 0.1 * near), brush(a, at, 24, 1100, 0.8, 0.08 * near);
    return;
  }
  // Everything on the table jumps, then patters down.
  if (m === 'shake') {
    knock(a, t, 400, 95, 0.4 * hard);
    for (let i = 0; i < 16; i++) brush(a, t + (i * i) / 330 + Math.random() * 0.02, 30, 1400 + Math.random() * 2400, 3, (0.2 * hard * (18 - i)) / 18);
    return;
  }
  if (m === 'five') return brush(a, t, 80, 1300, 0.7, 0.45), knock(a, t, 120, 240, 0.25);
  if (m === 'nudge') return knock(a, t, 120, 330, 0.14), knock(a, t + 0.16, 160, 415, 0.14);
  if (m === 'their-wave') return brush(a, t, 150, 1300, 0.7, 0.07), brush(a, t + 0.2, 150, 1700, 0.7, 0.07);
  // Bone on wood: quick taps that slow down as the dice do.
  if (m === 'roll') return [0, 0.07, 0.16, 0.3, 0.45, 0.56].forEach((d, i) => (knock(a, t + d, 30, 1500 - (i % 3) * 230, (0.12 - i * 0.012) * hard), knock(a, t + d, 50, 210, (0.16 - i * 0.018) * hard)));
  // Turned hardwood: a dry, bright click, sharper the harder two discs meet. A peg has rubber on it, and a hole gives back a hollow note.
  if (m === 'clack') return knock(a, t, 42, 2050 + 500 * hard, 0.16 * hard), knock(a, t, 24, 3300, 0.09 * hard), brush(a, t, 14, 3000, 0.9, 0.16 * hard);
  if (m === 'post') return knock(a, t, 70, 620, 0.2 * hard), brush(a, t, 20, 1500, 0.8, 0.12 * hard);
  if (m === 'sink') return knock(a, t, 160, 260, 0.34), knock(a, t + 0.05, 90, 980, 0.12), knock(a, t + 0.11, 60, 840, 0.06);
  if (m === 'ditch') return knock(a, t, 110, 210, 0.2 * hard), brush(a, t, 120, 700, 0.6, 0.14 * hard), knock(a, t + 0.07, 50, 1300, 0.05 * hard);
  if (of === 'card') {
    if (m === 'lift') brush(a, t, 60, 3200, 0.9, 0.1);
    else if (m === 'tick') brush(a, t, 16, 2600, 1.4, 0.09);
    else brush(a, t, 70, 900, 0.7, 0.3 * hard), knock(a, t, 60, 130, 0.25 * hard);
    return;
  }
  const [high, higher] = { stone: [2300, 3700], tile: [1450, 2350], wood: [820, 1370], chip: [3100, 5200] }[of];
  if (m === 'lift') knock(a, t, 26, high, 0.05), brush(a, t, 30, 2400, 1, 0.05);
  else if (m === 'tick') knock(a, t, 12, high, 0.035);
  else knock(a, t, 60, high, 0.13 * hard), knock(a, t, 34, higher, 0.07 * hard), knock(a, t, 80, 170, 0.3 * hard);
}

/** Pieces have come down on a table `width` units wide: each card is heard on the side where it lies, and louder the harder it was thrown. Only this
 * player's own is felt. */
export function touchdown(landings: Landing[], width: number): void {
  for (const l of landings.splice(0)) {
    if (l.stuff) {
      hear('land', l.stuff, 0.6 + 0.8 * l.hard);
    } else if (!isMuted()) {
      const takes = recordings.get('card')?.land ?? [];
      const n = turns.get('card:land') ?? 0;
      turns.set('card:land', n + 1);
      impact(l.hard, l.x / width, takes[n % takes.length]);
    }
    if (l.mine && !isMuted()) buzz('land');
  }
}

/** A finger crossing a row of places ticks no faster than this. */
const TICK_GAP = 70;
let ticked = -Infinity;

/** Plays one moment: its sound, unless the table is muted, and its vibration, where the browser has one and the player has not turned it
 * off. `hard` is how firmly a piece came down or two met, about 0.6 to 1.4; under 0.3 is heard and not felt. */
export function feel(m: Moment, of: Stuff = 'card', hard = 1): void {
  if (m === 'tick') {
    const now = performance.now();
    if (now - ticked < TICK_GAP) return;
    ticked = now;
  }
  hear(m, of, hard);
  if (hard < 0.3) return;
  buzz(m);
}

function buzz(m: Moment): void {
  const p = pulses(m, document.documentElement.dataset.vibration);
  // The browser ignores this until the player has finished one touch inside the frame, and some never vibrate at all.
  if (p) navigator.vibrate?.(p);
}
