// What the shell and a host say to each other about voice notes. A host that offers them says so in its chat settings; one that doesn't
// never hears of them, and its tables show no button.
import type { ChatMessage, ChatSettings } from '@boardgamecommons/core';
import { apiUrl } from '../store.ts';
import type { VoiceNoteInfo } from './note.tsx';

/** What a host adds to a chat message that is a voice note. Its `text` is the words alone, for a page that knows nothing of voice. */
export type Voice = Omit<VoiceNoteInfo, 'id'>;
type Pair = readonly [number, number];

export const offersVoice = (settings: ChatSettings): boolean => 'voice' in settings && settings.voice === true && !settings.reactionsOnly;

const list = <T,>(x: unknown, ok: (one: unknown) => boolean): T[] => (Array.isArray(x) && x.every(ok) ? x : []);
const isPair = (x: unknown): x is Pair => Array.isArray(x) && x.length === 2 && x.every(Number.isFinite);

/** The voice note in a message, or null when it is only words. */
export function noteIn(message: ChatMessage): VoiceNoteInfo | null {
  const v = 'voice' in message ? (message.voice as Partial<Voice> | null) : null;
  if (!v || typeof v !== 'object' || !Number.isFinite(v.seconds)) return null;
  return {
    id: message.id,
    seconds: v.seconds!,
    levels: list<number>(v.levels, Number.isFinite).slice(0, 64),
    words: list(v.words, (w) => w === null || typeof w === 'string'),
    screams: list(v.screams, isPair),
  };
}

export interface Outgoing {
  /** The same for every try, so a note sent twice arrives once. */
  id: string;
  file: Blob;
  levels: readonly number[];
  /** Where this device has put screams, in seconds. */
  screams: readonly Pair[];
}
/** `cut`: when the refused words are, in seconds of the file just sent. Nobody has heard it, and the host keeps none of it. */
export type Answer = { sent: true } | { cut: Pair[] } | { error: string; again: boolean };

export async function sendNote(tableId: string, token: string, note: Outgoing): Promise<Answer> {
  const body = new FormData();
  body.set('token', token);
  body.set('note', JSON.stringify({ id: note.id, levels: note.levels, screams: note.screams }));
  body.set('file', note.file);
  try {
    const res = await fetch(apiUrl(`/tables/${tableId}/voice`), { method: 'POST', body, signal: AbortSignal.timeout(60_000) });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) return { error: json.error ?? 'Your voice note wasn’t sent.', again: res.status >= 500 || res.status === 429 };
    if (json.cut === undefined) return { sent: true };
    const cut = list<Pair>(json.cut, isPair);
    return cut.length ? { cut } : { error: 'Your voice note wasn’t sent.', again: false }; // it was refused, and this page can't tell where
  } catch {
    return { error: 'No connection. Your voice note wasn’t sent.', again: true };
  }
}

/** The recording itself. The seat's token goes in a header, because an address ends up in logs. */
export async function loadNote(tableId: string, token: string, id: string): Promise<Blob> {
  const res = await fetch(apiUrl(`/tables/${tableId}/voice/${encodeURIComponent(id)}`), { headers: { authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Error(`The recording answered ${res.status}.`);
  return res.blob();
}
