// Players, their shapes and their edge goals, as text. The swap rule's action sits in the tray.
import { SEAT_SHAPES, type Json, type ToGame } from '@boardgamecommons/core';
import { formatSeat } from '@boardgamecommons/presentation';
import type { HexScene } from './model.ts';

export function Hud({ scene, msg }: { scene: HexScene; msg: ToGame }) {
  const goals = ['top ↔ bottom', 'left ↔ right'];
  return (
    <ul className="players" aria-label="Players and edge goals">
      {scene.seats.map((s, i) => (
        <li key={s} className={!scene.winner && msg.frame.activeSeats.includes(s) ? 'is-active' : ''}>
          <span aria-hidden="true" style={{ color: `var(--bgc-seat-${i})` }}>{SEAT_SHAPES[i]} </span>
          {formatSeat(msg.frame, s)}: connects {goals[i]}
        </li>
      ))}
    </ul>
  );
}

export function Tray({ scene, propose }: { scene: HexScene; msg: ToGame; propose: (m: Json) => void }) {
  if (scene.swapIndex === undefined) return null;
  return (
    <div className="tray" role="group" aria-label="Swap rule">
      <span className="tray-note">Pie rule: take the opening stone instead of placing.</span>
      <button type="button" className="action swap-btn" data-move-index={scene.swapIndex} aria-pressed={scene.swapSelected} onClick={() => propose(scene.swapMove)}>
        Swap sides
      </button>
    </div>
  );
}
