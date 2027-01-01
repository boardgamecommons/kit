import { useRef, useState } from 'react';
import { TUTORIAL_TEXT_MAX, tutorialProblem, type Tutorial } from '@boardgamecommons/core';
import { ariaDisabledButton, politeStatusProps } from './focus-guard.ts';
import { useLessonHome } from './own-page.ts';
import { goToTable } from './local/games.ts';
import { previewLesson, replayLesson } from './local/room.ts';

type Draft = Awaited<ReturnType<typeof replayLesson>>;
const maxFile = 250_000;
const maxLink = 16_384;

function playable({ linkToken, version, tutorial }: Draft) {
  const hash = encodeURIComponent(JSON.stringify({ version, tutorial }));
  const link = new URL('/g/' + encodeURIComponent(linkToken) + '/learn#exercise=' + hash, location.origin);
  return link.href.length <= maxLink ? link.href : null;
}

export function SharedLesson({ linkToken }: { linkToken: string }) {
  const home = useLessonHome(linkToken);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function open() {
    setBusy(true);
    try {
      if (location.href.length > maxLink) throw new Error('Ask for the lesson file. This link is too long.');
      const payload = JSON.parse(decodeURIComponent(location.hash.slice('#exercise='.length)));
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error('This lesson link is incomplete.');
      const { version, tutorial } = payload;
      if (typeof version !== 'string' || !version) throw new Error('This exercise is missing its game version.');
      goToTable(await previewLesson(linkToken, tutorial, version), 'replace');
    } catch (e) {
      setError(e instanceof SyntaxError || e instanceof URIError ? 'This lesson link is incomplete.' : (e as Error).message);
      setBusy(false);
    }
  }
  return <section className="card">
    <h1>Shared lesson</h1>
    <p>This replaces the last Studio preview for this game on this device. Your regular lesson keeps its place.</p>
    {error && <p role="alert">{error}</p>}
    <button type="button" className="primary" disabled={busy} onClick={open}>{busy ? 'Checking…' : 'Play lesson'}</button>
    <a className="btn quiet" href={home}>Back to game</a>
  </section>;
}

export function ImportLesson({ linkToken }: { linkToken: string }) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function open(file: File) {
    setBusy(true);
    setError('');
    try {
      if (file.size > maxFile) throw new Error('Choose a lesson under 250 KB.');
      goToTable(await previewLesson(linkToken, JSON.parse(await file.text())));
    } catch (e) {
      setError(e instanceof SyntaxError ? 'Choose a valid tutorial.json file.' : (e as Error).message);
      setBusy(false);
    }
  }
  return <details className="lesson-import">
    <summary>Open a lesson file</summary>
    <p>Choose a tutorial.json for this game. A checked lesson replaces the last Studio preview on this device.</p>
    <input type="file" aria-label="Lesson file" accept="application/json,.json" disabled={busy} onChange={e => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (file) void open(file);
    }} />
    {busy && <p role="status">Checking lesson…</p>}
    {error && <p role="alert">{error}</p>}
  </details>;
}

function download(tutorial: Tutorial) {
  const data = new Blob([JSON.stringify(tutorial, null, 2) + '\n'], { type: 'application/json' });
  if (data.size > maxFile) throw new Error('Choose an earlier move to fit the lesson in 250 KB.');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(data);
  a.download = 'tutorial.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30_000);
}

export function LessonStudio({ tableId, position, seeking, pause }: {
  tableId: string; position: number; seeking: boolean; pause(): void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [draft, setDraft] = useState<Draft>();
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [index, setIndex] = useState(0);
  const steps = draft?.tutorial.steps;
  const link = draft && playable(draft);

  async function begin() {
    pause();
    setBusy(true);
    setError('');
    setNote('');
    setDraft(undefined);
    dialog.current?.showModal();
    window.dispatchEvent(new Event('bgc:panel'));
    try {
      const next = await replayLesson(tableId, position);
      setIndex(next.tutorial.steps.length - 2);
      setDraft(next);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function edit(i: number, text: string) {
    if (!draft || !steps) return;
    setNote('');
    setError('');
    setDraft({ ...draft, tutorial: { ...draft.tutorial, steps: steps.map((s, j) => i === j ? { ...s, text } : s) } });
  }

  async function useDraft(action: 'play' | 'file' | 'link') {
    if (!draft || busy) return;
    setNote('');
    const problem = tutorialProblem(draft.tutorial);
    if (problem) return setError(problem);
    setError('');
    setBusy(true);
    try {
      if (action === 'play') goToTable(await previewLesson(draft.linkToken, draft.tutorial, draft.version));
      else if (action === 'file') {
        download(draft.tutorial);
        setNote('Lesson saved');
      } else if (link) {
        await navigator.clipboard.writeText(link);
        setNote('Playable link copied');
      }
    } catch (e) {
      setError(action === 'link' ? 'Could not copy the link. Save the lesson file instead.' : (e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return <>
    <button type="button" className="secondary" data-testid="make-lesson" disabled={!position || seeking || busy} onClick={begin}>Make a lesson</button>
    <dialog ref={dialog} className="card ballot-dialog lesson-studio" aria-labelledby="studio-title" onClose={() => window.dispatchEvent(new Event('bgc:panel'))}>
      <div className="ballot-head">
        <h2 id="studio-title">Make a lesson</h2>
        <button type="button" className="quiet ballot-close" onClick={() => dialog.current?.close()}>Close</button>
      </div>
      {steps && <div className="form ballot-form">
        {steps.length > 2 && <div className="lesson-steps">
          <button type="button" className="quiet" {...ariaDisabledButton(!index, () => setIndex(index - 1))}>Previous</button>
          <strong {...politeStatusProps()}>Turn {index + 1} of {steps.length - 1}</strong>
          <button type="button" className="quiet" {...ariaDisabledButton(index === steps.length - 2, () => setIndex(index + 1))}>Next</button>
        </div>}
        <label>Move to teach<textarea maxLength={TUTORIAL_TEXT_MAX} rows={3} value={steps[index].text} onChange={e => edit(index, e.target.value)} /></label>
        <label>After the last move<textarea maxLength={TUTORIAL_TEXT_MAX} rows={2} value={steps[steps.length - 1].text} onChange={e => edit(steps.length - 1, e.target.value)} /></label>
        <p className="ballot-intro">Anyone with the file or link can see the deal, your notes and every move up to move {position}.</p>
        <button type="button" className="primary" data-testid="lesson-preview" disabled={busy} onClick={() => useDraft('play')}>Play lesson</button>
        <div className="lesson-actions">
          <button type="button" className="secondary" data-testid="lesson-download" disabled={busy} onClick={() => useDraft('file')}>Save lesson file</button>
          {link && <button type="button" className="secondary" disabled={busy} onClick={() => useDraft('link')}>Copy playable link</button>}
        </div>
        {!link && <p role="status">This lesson is too long for a link. Share the file instead.</p>}
      </div>}
      {error && <p role="alert">{error}</p>}
      <p role="status">{busy ? 'Checking lesson…' : note}</p>
    </dialog>
  </>;
}
