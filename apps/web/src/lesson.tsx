// Learning a game by playing it: the panel beside a lesson's table. Each step says one thing, points at it on the board, and leads on when
// it is read or played. Its one main button takes the keyboard at every step, so Enter alone carries a player through what is only read.
import { useLessonHome } from './own-page.ts';
import { canonicalJson, type Json } from '@boardgamecommons/core';
import { useCallback, useEffect, useRef, useState } from 'react';
import { goToTable } from './local/games.ts';
import { lessonNext, lessonNow, openLesson, practiceOrigin, replayExercise, tryTurn, watchLesson, type LessonNow } from './local/room.ts';

function hint(patterns: Json[], legal: Json[]): Json {
  const fields = (v: Json): v is Record<string, Json> => !!v && typeof v === 'object' && !Array.isArray(v);
  for (const wanted of patterns) {
    for (const move of legal) {
      if (fields(wanted) && fields(move)
        ? Object.entries(wanted).every(([k, v]) => Object.hasOwn(move, k) && canonicalJson(v) === canonicalJson(move[k]))
        : canonicalJson(wanted) === canonicalJson(move)) return move;
    }
  }
  return patterns[0];
}

export function LessonPanel({ tableId, linkToken, gameTitle, onPoint, legal, suggest, clearMessage, inert }: {
  tableId: string;
  linkToken: string | undefined;
  gameTitle: string | null;
  /** Rings these things on the board. With `focus`, the keyboard goes to the first that can be played. */
  onPoint(ids: string[], focus?: boolean): void;
  legal: Json[];
  suggest?: (move: Json) => void;
  clearMessage(): void;
  inert: boolean;
}) {
  const home = useLessonHome(linkToken ?? '');
  const [now, setNow] = useState<LessonNow | null>(null);
  const [offer, setOffer] = useState<() => Promise<string>>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const main = useRef<HTMLButtonElement & HTMLAnchorElement>(null);
  const point = useRef(onPoint);
  point.current = onPoint;
  useEffect(() => {
    let live = true;
    let shown = '';
    const read = (branch?: () => Promise<string>) => void lessonNow(tableId).then((next) => {
      if (!live) return;
      setOffer(() => branch);
      setError('');
      // The table also speaks up when a second tab opens it, and that is no new step.
      const is = next && `${next.started}:${next.index}`;
      if (!next || is === shown) return;
      shown = is!;
      setNow(next);
      setBusy(false);
    });
    const stop = watchLesson(tableId, read);
    read();
    return () => {
      live = false;
      stop();
    };
  }, [tableId]);
  useEffect(() => {
    if (!now) return;
    point.current(now.step.point ?? []);
    main.current?.focus({ preventScroll: true });
  }, [now]);
  const next = useCallback(() => {
    setBusy(true);
    void lessonNext(tableId).then((went) => went || setBusy(false), () => setBusy(false));
  }, [tableId]);
  const again = () => {
    if (!linkToken) return;
    setBusy(true);
    if (now?.kind) void replayExercise(tableId).catch(failed);
    else void openLesson({ linkToken, again: true }).then((r) => { if ('error' in r) failed(new Error(r.error)); }, failed);
  };
  const failed = (e: Error) => {
    setError(e.message);
    setBusy(false);
  };
  if (!now) return null;
  const show = () => {
    setOffer(undefined);
    clearMessage();
    const ids = now.step.show ?? now.step.point;
    if (ids?.length) onPoint(ids, true);
    else if (now.step.moves) suggest?.(hint(now.step.moves, legal));
  };
  const play = linkToken && home;
  const primary = { ref: main, className: 'btn primary', 'aria-describedby': 'lesson-text' };
  // A new button each step, so taking focus again makes a screen reader read the new text.
  const step = `${now.started}:${now.index}`;
  const [current, total] = now.kind === 'turn' ? [now.over ? 2 : 1, 2] : [now.index + 1, now.steps];
  return (
    <section className="dock lesson" data-testid="lesson" data-step={now.index + 1} aria-label={gameTitle ? `Learn ${gameTitle}` : 'Lesson'} inert={inert}>
      <div className="lesson-head">
        <span className="lesson-count" aria-hidden="true">{current} / {total}</span>
        <progress max={total} value={current} aria-label={`Step ${current} of ${total}`} />
        {!now.over && play && <a className="btn quiet" data-testid="lesson-skip" href={play}>Skip</a>}
      </div>
      {now.kind && <strong className="lesson-mode">{now.kind === 'turn' ? 'Try a turn' : 'Studio lesson'}</strong>}
      <p id="lesson-text" className="lesson-text" data-testid="lesson-text">{now.step.text}</p>
      {error && <p role="alert">{error}</p>}
      <div className="lesson-actions">
        {offer && <button type="button" className="secondary lesson-fork" data-testid="lesson-fork" disabled={busy}
          onClick={() => { setBusy(true); void offer().then(id => goToTable(id), failed); }}>Play it anyway</button>}
        {now.over ? (
          <>
            {play && <a key={step} {...primary} data-testid="lesson-play" href={play}>Play a real game</a>}
            {now.kind === 'turn' && play && <a className="btn quiet" href={`/g/${linkToken}/learn`}>Full lesson</a>}
            <button type="button" className="quiet" data-testid="lesson-again" disabled={busy} onClick={again}>Start again</button>
          </>
        ) : now.step.moves ? (
          <button key={step} type="button" {...primary} data-testid="lesson-show" disabled={!suggest && !(now.step.show ?? now.step.point)?.length} onClick={show}>Show me</button>
        ) : (
          <button key={step} type="button" {...primary} data-testid="lesson-next" aria-busy={busy || undefined} onClick={() => !busy && next()}>Next</button>
        )}
      </div>
    </section>
  );
}

/** `/g/<link>/learn`: opens the game's lesson where this device left it. */
export function LearnPage({ linkToken }: { linkToken: string }) {
  const [error, setError] = useState('');
  const home = useLessonHome(linkToken);
  const open = useCallback(() => {
    setError('');
    if (new URLSearchParams(location.search).has('turn')) {
      void tryTurn(linkToken).then(id => goToTable(id, 'replace'), e => setError(e.message));
      return;
    }
    void openLesson({ linkToken }).then((r) => ('error' in r ? setError(r.error) : goToTable(r.tableId, 'replace')));
  }, [linkToken]);
  useEffect(open, [open]);
  return (
    <section className="card" data-testid="learn">
      <h1>{error ? 'Could not open this lesson' : 'Opening the lesson…'}</h1>
      {error && (
        <>
          <p role="alert">{error}</p>
          <div className="load-error-actions">
            <button type="button" className="primary" onClick={open}>Try again</button>
            <a className="btn secondary" href={home}>Play instead</a>
          </div>
        </>
      )}
    </section>
  );
}

export function BackToLesson({ tableId }: { tableId: string }) {
  const [source, setSource] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    void practiceOrigin(tableId).then(id => { if (active) setSource(id); }, () => {});
    return () => { active = false; };
  }, [tableId]);
  return source ? <a className="btn secondary lesson-return" href={`/t/${source}`} data-testid="lesson-return">Back to the lesson</a> : null;
}
