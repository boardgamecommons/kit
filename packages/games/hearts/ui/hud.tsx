// Inline "Last trick" summary pill above the felt showing the four cards, winner, and penalty points.
import type { ToGame } from '@boardgamecommons/core';
import { formatSeat } from '@boardgamecommons/presentation';
import { cardShort, type HeartsScene, type LastTrick } from './model.ts';

export function Hud({ scene, msg }: { scene: HeartsScene; msg: ToGame }) {
  const v = msg.frame.view as { lastTrick?: LastTrick | null };
  const last = v.lastTrick;
  if (!last) return null;
  const winner = formatSeat(msg.frame, last.winner);
  const cards = last.cards.map((c) => cardShort(c.card)).join(' ');
  const pts = `${last.points} ${last.points === 1 ? 'pt' : 'pts'}`;
  return (
    <div className="last-trick" data-testid="last-trick" data-trick-hold={scene.holding ? 'true' : undefined} role="status" aria-label={`Last trick: ${winner} won ${cards} for ${pts}`}>
      <span>Last trick · {winner} won · {cards} · {pts}</span>
    </div>
  );
}
