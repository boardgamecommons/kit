// A player's figure beside their name, outside the game. The name and the seat's shape say who it is, so screen readers skip this, and the
// page works the same if the drawings never come.
import { useEffect, useRef } from 'react';
import type { FigureId } from '@boardgamecommons/core';

export function SeatFigure({ id, place, bot = false, act }: { id: FigureId; place: number; bot?: boolean; act?: 'win' | 'lose' | 'wave' }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    let leave = () => {};
    let gone = false;
    import('./figure-kit.ts').then(({ Figure, woodcuts }) => {
      if (gone) return;
      const figure = new Figure(ref.current!, woodcuts[id], { seat: place, bot });
      leave = () => figure.remove();
      if (act) figure.perform(act);
    }, () => {});
    return () => {
      gone = true;
      leave();
    };
  }, [id, place, bot, act]);
  return <span ref={ref} className="seat-figure" data-figure={id} aria-hidden="true" />;
}
