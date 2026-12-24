// Character voice: off at first, because turning it on downloads 66 MB. Once it's on, a player can hear themselves before anyone else does.
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { FigureId } from '@boardgamecommons/core';
import { Switch } from '../switch.tsx';
import type { Changer } from './changer.ts';
import FILES from './files.json' with { type: 'json' };
import { HoldToTalk } from './hold.tsx';
import { playNote } from './note.tsx';
import { wavFile } from './note-file.ts';
import type { Recorded } from './record.ts';

export const KEY = 'bgc:character-voice';
const MB = Math.round(Object.values(FILES).reduce((n, f) => n + f.bytes, 0) / 1e6);

/** Whether this player asked for their character's voice. Kept in the browser, and off unless they did. */
export function characterVoice(): boolean {
  try {
    return localStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
}
function keep(on: boolean) {
  try {
    if (on) localStorage.setItem(KEY, '1');
    else localStorage.removeItem(KEY);
  } catch {} // private mode: it lasts for this page only
}

const CSS = `
.voice-setting { display: grid; gap: var(--bgc-space-2); }
.voice-row { display: flex; align-items: center; justify-content: space-between; gap: var(--bgc-space-3); min-height: var(--bgc-target); }
.voice-row progress { width: 100%; }
`;

export function CharacterVoice({ changer, figure, muted }: { changer: Changer; figure: FigureId; muted?: boolean }) {
  const state = useSyncExternalStore(changer.subscribe, changer.state);
  const [on, setOn] = useState(characterVoice);
  const [problem, setProblem] = useState('');
  const [changing, setChanging] = useState(false);
  const mine = useRef(figure);
  mine.current = figure;
  // Turned on in an earlier visit: use what was kept, and never download again without asking.
  useEffect(() => {
    if (characterVoice() && changer.state().at === 'off') changer.start({ download: false });
  }, [changer]);
  const start = () => {
    setProblem('');
    changer.start({ download: true });
  };
  const flip = (next: boolean) => {
    setOn(next);
    keep(next);
    if (next) start();
    else changer.stop();
  };
  const hear = async (note: Recorded) => {
    setProblem('');
    setChanging(true);
    try {
      const pcm = await changer.change(note.pcm, mine.current);
      setChanging(false);
      await playNote(wavFile(pcm), { id: 'self', seconds: note.seconds, levels: [], words: [] }, () => undefined);
    } catch {
      if (changer.state().at !== 'off') setProblem('That didn’t work. Try again.'); // turned off meanwhile: nothing went wrong
    } finally {
      setChanging(false);
    }
  };
  const share = state.at === 'downloading' ? Math.floor(state.share * 100) : 0;
  return (
    <div className="voice-setting" data-testid="character-voice" data-state={on ? state.at : 'off'}>
      <style href="bgc-character-voice" precedence="default">{CSS}</style>
      <Switch id="character-voice-switch" label={on ? 'Character voice' : `Character voice (${MB} MB)`} on={on} onChange={flip} />
      {on && state.at === 'downloading' && (
        <div className="voice-row">
          <progress max={100} value={share} aria-label="Downloading voices" />
          <span aria-hidden="true">{share}%</span>
        </div>
      )}
      {on && (state.at === 'opening' || changing) && <p className="msg" role="status">{changing ? 'Changing your voice' : 'Getting voices ready'}</p>}
      {on && (state.at === 'failed' || state.at === 'missing') && (
        <div className="voice-row">
          <span role="alert">{state.at === 'failed' ? 'The voices didn’t load.' : 'The voices were cleared from this browser.'}</span>
          <button type="button" data-testid="character-voice-retry" onClick={start}>{state.at === 'failed' ? 'Try again' : `Download ${MB} MB`}</button>
        </div>
      )}
      {on && state.at === 'ready' && (
        <div className="voice-row">
          <span>Hear yourself</span>
          <HoldToTalk onNote={(n) => void hear(n)} onProblem={setProblem} muted={muted} disabled={changing} />
        </div>
      )}
      {problem && <p className="msg" role="alert">{problem}</p>}
    </div>
  );
}
