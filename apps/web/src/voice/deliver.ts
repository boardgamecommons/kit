// Sends one recording: in the figure's voice if the player asked for that, and with screams for the words the host refuses.
import type { FigureId } from '@boardgamecommons/core';
import { VOICE_RATE } from './changer.ts';
import { noteFile } from './note-file.ts';
import type { Recorded } from './record.ts';
import { before, fill, holesIn, screamsOf, silence } from './scream.ts';
import type { Answer, Outgoing } from './wire.ts';

type Samples = Float32Array<ArrayBuffer>;
/** How often the host may still hear a refused word, and how much wider, in seconds, each next cut there is. */
const TRIES = 4;
const WIDER = 0.12;
const BARS = 32;

/** The wave others see: how loud each part is against the loudest, 0 to 1. */
export function levelsOf(pcm: Float32Array): number[] {
  const step = Math.max(1, pcm.length / BARS);
  const loud = Array.from({ length: BARS }, (_, i) => {
    const from = Math.floor(i * step), to = Math.min(pcm.length, Math.floor((i + 1) * step));
    let sum = 0;
    for (let k = from; k < to; k++) sum += pcm[k] * pcm[k];
    return Math.sqrt(sum / Math.max(1, to - from));
  });
  const top = Math.max(...loud, 0.001);
  return loud.map((x) => Math.round((x / top) * 100) / 100);
}

export async function deliver(id: string, note: Recorded, { figure, change, send, screams = screamsOf }: {
  figure: FigureId;
  /** Changes a voice. Left out, the note goes in the player's own. It must throw when it can't: their own voice is never sent instead. */
  change?: (pcm: Samples, figure: FigureId) => Promise<Samples>;
  send(note: Outgoing): Promise<Answer>;
  screams?: (figure: FigureId) => Promise<Samples[]>;
}): Promise<Exclude<Answer, { cut: unknown }>> {
  // A changed voice is as long as the recording, so the host's times fit both, and what is cut is cut before the change.
  const voiced = async (pcm: Samples) => (change ? change(pcm, figure) : pcm);
  const first = await voiced(note.pcm);
  let answer = await send({ id, file: change ? await noteFile(first) : note.file, levels: levelsOf(first), screams: [] });
  if (!('cut' in answer)) return answer;
  let cut = answer.cut;
  const own = await screams(figure);
  for (let n = 1; n <= TRIES; n++) {
    const holes = holesIn(cut, note.pcm.length);
    if (holes.reduce((n, [a, b]) => n + b - a, 0) > note.pcm.length - VOICE_RATE / 5) break; // nothing left to hear
    const made = fill(await voiced(silence(note.pcm, holes)), holes, own);
    answer = await send({ id, file: await noteFile(made.pcm), levels: levelsOf(made.pcm), screams: made.screams });
    if (!('cut' in answer)) return answer;
    // What it still hears is a word cut too tight, or one it hadn't heard before.
    cut = [...cut, ...before(answer.cut, holes, made.screams).map(([from, to]) => [from - WIDER * n, to + WIDER * n] as const)];
  }
  return { error: 'Your voice note wasn’t sent.', again: false };
}
