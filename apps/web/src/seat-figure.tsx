// A player's figure beside their name, outside the game. The name and the seat's shape say who it is, so screen readers skip this, and the
// page works the same if the drawings never come.
import { useEffect, useId, useRef, useState } from 'react';
import { FIGURE_IDS, type FigureId } from '@boardgamecommons/core';

export function SeatFigure({ id, place, bot = false, act, level }: {
  id: FigureId;
  place: number;
  bot?: boolean;
  act?: 'win' | 'lose' | 'wave';
  /** Given what to call with the loudness of this player's voice, 0 to 1, and returns what stops that. */
  level?: (hear: (level: number) => void) => () => void;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    let leave = () => {};
    let gone = false;
    import('./figure-kit.ts').then(({ Figure, woodcuts }) => {
      if (gone) return;
      const figure = new Figure(ref.current!, woodcuts[id], { seat: place, bot });
      const quiet = level?.((loud) => figure.talk(loud));
      leave = () => {
        quiet?.();
        figure.remove();
      };
      if (act) figure.perform(act);
    }, () => {});
    return () => {
      gone = true;
      leave();
    };
  }, [id, place, bot, act, level]);
  return <span ref={ref} className="seat-figure" data-figure={id} aria-hidden="true" />;
}

const nameOf = (id: FigureId) => id[0].toUpperCase() + id.slice(1);

/** Where a player changes their own figure. Nobody has to: a seat comes with one. */
export function FigureChoice({ id, place, onChoose }: { id: FigureId; place: number; onChoose: (id: FigureId) => void }) {
  const [open, setOpen] = useState(false);
  // Shown at once: the table hears of it a moment later.
  const [picked, setPicked] = useState(id);
  const list = useId();
  return (
    <div className="figure-choice">
      <button type="button" className="quiet" data-testid="change-figure" aria-expanded={open} aria-controls={open ? list : undefined} onClick={() => (setPicked(id), setOpen((o) => !o))}>
        {open ? 'Done' : 'Change your piece'}
      </button>
      {open && (
        <div id={list} role="group" aria-label="Your piece">
          {FIGURE_IDS.map((f) => (
            <button key={f} type="button" data-testid={`figure-${f}`} aria-pressed={f === picked} onClick={() => (setPicked(f), onChoose(f))}>
              <SeatFigure id={f} place={place} act={f === picked ? 'wave' : undefined} />
              {nameOf(f)}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
