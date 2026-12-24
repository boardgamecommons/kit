// Plain-text Move Log formatter for Crokinole events. No HTML, no DOM dependencies.
import type { GameEvent, SeatId } from '@boardgamecommons/core';

export function describeEvent(e: GameEvent, _names: Record<SeatId, string>): string | null {
  if (e.type === 'passed') return 'had no room to flick';
  if (e.type === 'flicked') {
    if (e.fouled) return 'missed, and the disc came off';
    const did = [];
    if (Number(e.twenties)) did.push(Number(e.twenties) > 1 ? `made ${e.twenties} twenties` : 'made a twenty');
    if (Number(e.cleared)) did.push(`knocked ${e.cleared} off`);
    return did.length ? did.join(' and ') : e.hit ? 'hit a rival disc' : 'reached the 15 ring';
  }
  if (e.type === 'round' && Array.isArray(e.points)) return `round ${e.round} ended ${e.points.join(' to ')}`;
  return null;
}
