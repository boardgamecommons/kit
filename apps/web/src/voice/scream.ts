// Takes a refused word out of a recording. It is cut to silence first, so no trace of it reaches a changed voice, and then a scream goes
// in at the scream's own length, so nothing tells how long the word was.
import type { FigureId } from '@boardgamecommons/core';
import { VOICE_RATE } from './changer.ts';
import { samplesOf } from './record.ts';

type Samples = Float32Array<ArrayBuffer>;
/** Where a word was, in samples. */
export type Hole = readonly [number, number];

/** Seconds as samples, in order and joined where they touch. `wider` takes that many more seconds from each side. */
export function holesIn(cut: readonly (readonly [number, number])[], length: number, wider = 0): Hole[] {
  const at = (s: number) => Math.max(0, Math.min(length, Math.round(s * VOICE_RATE)));
  const out: [number, number][] = [];
  for (const [a, b] of cut.map(([from, to]) => [at(from - wider), at(to + wider)]).filter(([a, b]) => b > a).sort((x, y) => x[0] - y[0])) {
    const last = out.at(-1);
    if (last && a <= last[1]) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out;
}

const FADE = VOICE_RATE / 100;
export function silence(pcm: Samples, holes: readonly Hole[]): Samples {
  const out = pcm.slice();
  for (const [a, b] of holes) {
    for (let k = 1; k <= FADE; k++) {
      if (a >= k) out[a - k] *= k / FADE;
      if (b + k <= out.length) out[b + k - 1] *= k / FADE;
    }
    out.fill(0, a, b);
  }
  return out;
}

/** Puts a scream in each hole, taking turns. `screams` says when each starts and ends, in seconds of the new recording. */
export function fill(pcm: Samples, holes: readonly Hole[], screams: readonly Samples[]): { pcm: Samples; screams: [number, number][] } {
  const parts: Samples[] = [], times: [number, number][] = [];
  let from = 0, at = 0;
  const add = (p: Samples) => {
    parts.push(p);
    at += p.length;
  };
  holes.forEach(([a, b], n) => {
    add(pcm.subarray(from, a));
    const start = at;
    add(screams[n % screams.length]);
    times.push([start / VOICE_RATE, at / VOICE_RATE]);
    from = b;
  });
  add(pcm.subarray(from));
  const out = new Float32Array(at);
  let to = 0;
  for (const p of parts) {
    out.set(p, to);
    to += p.length;
  }
  return { pcm: out, screams: times };
}

/** Times in a recording that has been through fill(), as times in the one before it. Any part of a scream stands for its whole word. */
export function before(times: readonly (readonly [number, number])[], holes: readonly Hole[], screams: readonly (readonly [number, number])[]): [number, number][] {
  const back = (t: number, end: boolean) => {
    let shift = 0;
    for (const [i, [from, to]] of screams.entries()) {
      const [a, b] = [holes[i][0] / VOICE_RATE, holes[i][1] / VOICE_RATE];
      if (t < from) break;
      if (t <= to) return end ? b : a;
      shift = b - to;
    }
    return t + shift;
  };
  return times.map(([from, to]) => [back(from, false), back(to, true)]);
}

/** A yelp that shoots up, wobbles and falls, for a figure whose own screams don't load. */
export function yelp(): Samples {
  const out = new Float32Array(Math.round(VOICE_RATE * 0.75));
  let turn = 0;
  for (let i = 0; i < out.length; i++) {
    const t = i / out.length;
    turn += (420 + 900 * Math.sin(Math.PI * Math.min(1, t * 1.15)) + 70 * Math.sin(t * 52)) / VOICE_RATE;
    // A buzz with a few overtones sounds like a throat; a bare tone sounds like a machine.
    const buzz = [1, 2, 3, 4].reduce((n, k) => n + Math.sin(2 * Math.PI * k * turn) / k, 0);
    out[i] = 0.22 * buzz * Math.min(1, t * 25, (1 - t) * 8);
  }
  return out;
}

/** This figure's own screams, or the yelp. */
export async function screamsOf(figure: FigureId): Promise<Samples[]> {
  const found = await Promise.all([1, 2].map(async (n) => {
    try {
      const res = await fetch(`/voice/screams/${figure}-${n}.mp3`);
      return res.ok ? [await samplesOf(await res.blob())] : [];
    } catch {
      return [];
    }
  }));
  const own = found.flat();
  return own.length ? own : [yelp()];
}
