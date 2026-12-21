// Scores and the bag as text, and the Draw action in the thumb-zone tray.
import { SEAT_SHAPES, type Json, type ToGame } from '@boardgamecommons/core';
import { formatSeat } from '@boardgamecommons/presentation';
import type { GardenScene } from './model.ts';

export function Hud({ scene, msg }: { scene: GardenScene; msg: ToGame }) {
  const f = msg.frame;
  const v = f.view as { scores: Record<string, number>; handSizes: Record<string, number> };
  return (
    <ul className="scores" aria-label="Scores">
      {f.seats.map((s, i) => (
        <li key={s} className={!f.outcome && f.activeSeats.includes(s) ? 'is-active' : ''}>
          <span aria-hidden="true" style={{ color: `var(--bgc-seat-${i % 4})` }}>{SEAT_SHAPES[i % 4]} </span>
          {formatSeat(f, s)} <b>{v.scores[s] ?? 0}</b> · {v.handSizes[s] ?? 0} tiles
        </li>
      ))}
      <li>Bag: {scene.bag}</li>
    </ul>
  );
}

export function Tray({ scene, propose }: { scene: GardenScene; msg: ToGame; propose: (m: Json) => void }) {
  if (!scene.mine) return null;
  return (
    <div className="tray" role="group" aria-label="Tile bag">
      <button type="button" className="action draw-btn" data-action="draw" data-move-index={scene.drawIndex} aria-pressed={scene.drawSelected} disabled={scene.drawIndex === undefined} onClick={() => propose(scene.drawMove)}>
        {scene.bag > 0 ? `Draw a tile (${scene.bag} in the bag)` : 'End turn (the bag is empty)'}
      </button>
    </div>
  );
}
