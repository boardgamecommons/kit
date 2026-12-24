// Voice notes on a host (boardgamecommons#178). A note's words are made here from its recording, because words from a player's browser
// could be faked, and nobody hears a note until the word filter and the chat checker have read them. Until a host is given something that
// writes recordings out, it offers no voice at all.
import type { ChatVoice } from '@boardgamecommons/core';
import { VOICE_LEVELS_LIMIT } from '@boardgamecommons/core';
import { isRefused, refusedIn } from './filter.ts';

export interface WrittenWord {
  text: string;
  /** When it is said, in seconds. */
  from: number;
  to: number;
}
export interface WrittenOut {
  /** How long the whole recording is once decoded, silence and all. It is not when the last word ends: a player hears the rest too, and
   * a recording longer than a table takes is refused by this. */
  seconds: number;
  words: WrittenWord[];
}
/** Writes out what is said in a recording, whose type is one of AUDIO_TYPES. */
export type Transcriber = (recording: Uint8Array, type: string) => Promise<WrittenOut>;

/** A recording was not written out. It says why in fixed words, for the log, and never holds any of what was said. */
export class VoiceError extends Error {
  readonly reason: 'too-slow' | 'no-answer' | 'unreadable' | 'status';
  readonly status?: number;
  constructor(reason: VoiceError['reason'], status?: number) {
    super(`voice note not written out: ${reason}`);
    this.reason = reason;
    this.status = status;
  }
}

/** What a host sets to offer voice notes: something that takes a recording as a POST and answers with a `WrittenOut`. */
export interface VoiceEnv {
  TRANSCRIBE?: { fetch(url: string, init: object): Promise<Response> };
}
/** A page waits a minute for its answer, and this leaves the chat checker time. */
const WRITE_OUT_MS = 30_000;

/** The host's transcriber, or null when it offers no voice. */
export function transcriberFrom({ TRANSCRIBE: service }: VoiceEnv, timeoutMs = WRITE_OUT_MS): Transcriber | null {
  if (!service) return null;
  return async (recording, type) => {
    const signal = AbortSignal.timeout(timeoutMs);
    let status = 0;
    let written: unknown;
    try {
      const res = await service.fetch('http://transcribe/', { method: 'POST', headers: { 'content-type': type }, body: recording, signal });
      status = res.status;
      if (res.ok) written = await res.json();
      else await res.body?.cancel();
    } catch {
      // An error from here can quote the answer.
      throw new VoiceError(signal.aborted ? 'too-slow' : status ? 'unreadable' : 'no-answer');
    }
    if (status < 200 || status > 299) throw new VoiceError('status', status);
    return checked(written);
  };
}

const isTime = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x) && x >= 0;
function checked(written: unknown): WrittenOut {
  const { seconds, words } = (written ?? {}) as Partial<WrittenOut>;
  if (!isTime(seconds) || !Array.isArray(words) || !words.every((w) => typeof w?.text === 'string' && isTime(w.from) && isTime(w.to) && w.to >= w.from)) throw new VoiceError('unreadable');
  return { seconds, words: words.map((w) => ({ text: w.text.trim(), from: w.from, to: w.to })).filter((w) => w.text) };
}

/** Thirty seconds is about 100 KB as a phone records it, and 960 KB as the plain sound a changed voice can go out as. */
const MOST_PACKED = 512 * 1024;
const MOST_PLAIN = 1200 * 1024;
export const MOST_RECORDING = Math.max(MOST_PACKED, MOST_PLAIN);
/** A page stops at 30. Screams can be longer than the words they cover. */
const MOST_SECONDS = 40;
/** Nobody says more in that time. */
const MOST_WORDS = 300;
const MOST_TEXT = 2000;
/** The longest scream a page has is 1.25 seconds. */
const MOST_SCREAM = 1.6;

const starts = (b: Uint8Array, at: number, text: string) => b.length >= at + text.length && [...text].every((c, i) => b[at + i] === c.charCodeAt(0));
/** What a recording is by its first bytes, whatever its sender calls it, or null when it is none a table takes. */
export function audioType(b: Uint8Array): string | null {
  if (starts(b, 0, 'RIFF') && starts(b, 8, 'WAVE')) return 'audio/wav';
  if (starts(b, 0, 'OggS')) return 'audio/ogg';
  if (starts(b, 0, '\x1a\x45\xdf\xa3')) return 'audio/webm';
  if (starts(b, 4, 'ftyp')) return 'audio/mp4';
  return null;
}
export const isTooBig = (b: Uint8Array, type: string) => b.length > (type === 'audio/wav' ? MOST_PLAIN : MOST_PACKED);

/** What a page says of its own recording. */
export type NoteSent = { id: string; levels: number[]; screams: [number, number][] };
export function readNote(raw: unknown): NoteSent | null {
  let note: any;
  try {
    note = JSON.parse(String(raw));
  } catch {
    return null;
  }
  const { id, levels, screams } = note ?? {};
  if (typeof id !== 'string' || !id.trim() || id !== id.trim() || id.length > 128) return null;
  if (!Array.isArray(levels) || levels.length > VOICE_LEVELS_LIMIT || !levels.every((n) => isTime(n) && n <= 1)) return null;
  if (!Array.isArray(screams) || screams.length > MOST_SECONDS) return null;
  if (!screams.every((s, i) => Array.isArray(s) && s.length === 2 && s.every(isTime) && s[0] < s[1] && s[1] <= MOST_SECONDS && (i === 0 || s[0] >= screams[i - 1][1]))) return null;
  return { id, levels, screams };
}

export type Judged =
  | { is: 'fine'; voice: ChatVoice; /** Everything heard in it, for the chat checker and reports. */ said: string; text: string }
  /** When the refused words are, in seconds. */
  | { is: 'cut'; cut: [number, number][] }
  | { is: 'refused' }
  | { is: 'too-long' };

/** Decides on a recording from what was heard in it. `filter` is whether the table's word filter is on, and `asked` how many cuts
 * this host has asked for under the note's id. */
export function judge(written: WrittenOut, note: NoteSent, filter: boolean, asked: number): Judged {
  const { seconds, words } = written;
  if (seconds > MOST_SECONDS || words.length > MOST_WORDS) return { is: 'too-long' };
  const said = words.map((w) => w.text).join(' ');
  if (said.length > MOST_TEXT) return { is: 'too-long' };
  // Its sender says where the screams are. Each stands for a cut this host asked for, so a page can't put one over words of its choice in
  // a note nothing was refused in. What is heard under one is still in `said`.
  const screams = note.screams.length <= asked && note.screams.every(([from, to]) => to - from <= MOST_SCREAM && to <= seconds + 0.5) ? note.screams : [];
  if (filter) {
    const spans = refusedIn(words.map((w) => w.text));
    if (spans.length) {
      const refused = spans.reduce((n, [a, b]) => n + b - a, 0);
      if (refused * 2 > words.length) return { is: 'refused' };
      return { is: 'cut', cut: spans.map(([a, b]) => [words[a].from, Math.max(words[a].from + 0.05, ...words.slice(a, b).map((w) => w.to))]) };
    }
    if (isRefused(said)) return { is: 'refused' }; // something is there, and nobody can say where
  }
  // A scream can be heard as a word.
  const kept = words.filter((w) => !screams.some(([from, to]) => (w.from + w.to) / 2 >= from && (w.from + w.to) / 2 < to));
  const inOrder = [...kept.map((w) => ({ at: w.from, word: w.text as string | null })), ...screams.map(([at]) => ({ at, word: null }))].sort((a, b) => a.at - b.at);
  const text = kept.map((w) => w.text).join(' ');
  if (filter && isRefused(text)) return { is: 'refused' }; // the words left over make one
  return { is: 'fine', said, text, voice: { seconds, levels: note.levels, words: inOrder.map((w) => w.word), screams } };
}

/** Bytes of recordings, as base64, that one table keeps. Every seat has an even share. */
export const MOST_KEPT = 24 * 1024 * 1024;
/** Nobody can push their own note out before anyone has had time to report it. */
export const SAFE_MS = 600_000;
/** The recordings that a seat has over its share, oldest first out. Takes the share, and the time before which one may go. */
export const OVER_SHARE = `SELECT id FROM (
  SELECT r.id, r.ts, SUM(LENGTH(r.base64)) OVER (PARTITION BY c.seat ORDER BY r.ts DESC, r.rowid DESC) AS kept FROM recordings r JOIN chat c ON c.id = r.id
) WHERE kept > ? AND ts < ?`;
