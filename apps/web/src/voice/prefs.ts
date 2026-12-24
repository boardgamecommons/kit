// How this browser plays other people's voice notes.
import { useSyncExternalStore } from 'react';

export interface VoicePrefs {
  /** Play a note as it arrives, not only when it is tapped. */
  play: boolean;
  words: boolean;
}
const KEY = 'bgc:voice-notes';
const USUAL: VoicePrefs = { play: true, words: true };
const listeners = new Set<() => void>();
let now: VoicePrefs | null = null;

function read(): VoicePrefs {
  try {
    const kept = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return { play: kept.play !== false, words: kept.words !== false };
  } catch {
    return USUAL;
  }
}
const get = () => (now ??= read());
function subscribe(listener: () => void) {
  const elsewhere = (e: StorageEvent) => {
    if (e.key !== KEY && e.key !== null) return;
    now = null;
    listener();
  };
  listeners.add(listener);
  addEventListener('storage', elsewhere);
  return () => {
    listeners.delete(listener);
    removeEventListener('storage', elsewhere);
  };
}
export function setVoicePrefs(change: Partial<VoicePrefs>) {
  now = { ...get(), ...change };
  try {
    localStorage.setItem(KEY, JSON.stringify(now));
  } catch {} // private mode: it lasts for this page only
  for (const l of listeners) l();
}
export const useVoicePrefs = () => useSyncExternalStore(subscribe, get);
