// Learning a game by playing it: the panel beside a lesson's table. Each step says one thing, points at it on the board, and leads on when
// it is read or played. Its one main button takes the keyboard at every step, so Enter alone carries a player through what is only read.
import { useCallback, useEffect, useRef, useState } from 'react';
import { goToTable } from './local/games.ts';
import { lessonNext, lessonNow, openLesson, watchLesson, type LessonNow } from './local/room.ts';

export function LessonPanel({ tableId, linkToken, gameTitle, onPoint, inert }: {
  tableId: string;
  linkToken: string | undefined;
  gameTitle: string | null;
  /** Rings these things on the board. With `focus`, the keyboard goes to the first that can be played. */
  onPoint(ids: string[], focus?: boolean): void;
  inert: boolean;
}) {
  const [now, setNow] = useState<LessonNow | null>(null);
  const [busy, setBusy] = useState(false);
  const main = useRef<HTMLButtonElement & HTMLAnchorElement>(null);
  const point = useRef(onPoint);
  point.current = onPoint;
  useEffect(() => {
    let live = true;
    let shown = '';
    const read = () => void lessonNow(tableId).then((next) => {
      // The table also speaks up when a second tab opens it, and that is no new step.
      const is = next && `${next.started}:${next.index}`;
      if (!live || !next || is === shown) return;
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
    void openLesson({ linkToken, again: true }).then((r) => 'error' in r && setBusy(false));
  };
  if (!now) return null;
  const play = linkToken && `/g/${linkToken}`;
  const primary = { ref: main, className: 'btn primary', 'aria-describedby': 'lesson-text' };
  // A new button each step, so taking focus again makes a screen reader read the new text.
  const step = `${now.started}:${now.index}`;
  return (
    <section className="dock lesson" data-testid="lesson" data-step={now.index + 1} aria-label={gameTitle ? `Learn ${gameTitle}` : 'Lesson'} inert={inert}>
      <div className="lesson-head">
        <span className="lesson-count" aria-hidden="true">{now.index + 1} / {now.steps}</span>
        <progress max={now.steps} value={now.index + 1} aria-label={`Step ${now.index + 1} of ${now.steps}`} />
        {!now.over && play && <a className="btn quiet" data-testid="lesson-skip" href={play}>Skip</a>}
      </div>
      <p id="lesson-text" className="lesson-text" data-testid="lesson-text">{now.step.text}</p>
      <div className="lesson-actions">
        {now.over ? (
          <>
            {play && <a key={step} {...primary} data-testid="lesson-play" href={play}>Play a real game</a>}
            <button type="button" className="quiet" data-testid="lesson-again" disabled={busy} onClick={again}>Start again</button>
          </>
        ) : now.step.moves ? (
          <button key={step} type="button" {...primary} data-testid="lesson-show" onClick={() => onPoint(now.step.show ?? now.step.point ?? [], true)}>Show me</button>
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
  const open = useCallback(() => {
    setError('');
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
            <a className="btn secondary" href={`/g/${linkToken}`}>Play instead</a>
          </div>
        </>
      )}
    </section>
  );
}
