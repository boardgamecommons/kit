// The DOM part of the table that is text: scores, read from the same Scene as the stage.
import { SEAT_SHAPES } from '@boardgamecommons/core';
import type { ToGame } from '@boardgamecommons/core';
import { seatName, type TableScene } from './model.ts';

export function Hud({ msg }: { scene: TableScene; msg: ToGame }) {
  const f = msg.frame;
  const scores = (f.view as { scores: Record<string, number> }).scores;
  return (
    <ul className="scores" aria-label="Scores">
      {f.seats.map((s, i) => (
        <li key={s}>
          <span aria-hidden="true" style={{ color: `var(--bgc-seat-${i % SEAT_SHAPES.length})` }}>{SEAT_SHAPES[i % SEAT_SHAPES.length]} </span>
          {seatName(f, s)} <b>{scores[s]}</b>
        </li>
      ))}
    </ul>
  );
}
