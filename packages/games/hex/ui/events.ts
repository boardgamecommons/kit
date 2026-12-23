// Plain-text Move Log formatter for Hex events. No HTML, no DOM dependencies.
import type { GameEvent, SeatId } from '@boardgamecommons/core';

const COLS = 'ABCDEFGHIJKLM';
const coord = (q: number, r: number) => `${COLS[q] ?? q}${r + 1}`;

export function describeEvent(event: GameEvent, _seatNames: Record<SeatId, string>): string | null {
  switch (event.type) {
    case 'placed':
      return typeof event.q === 'number' && typeof event.r === 'number' ? `placed at ${coord(event.q, event.r)}` : null;
    case 'swapped':
      if (typeof event.q === 'number' && typeof event.r === 'number') {
        if (typeof event.fromQ === 'number' && typeof event.fromR === 'number')
          return `swapped ${coord(event.fromQ, event.fromR)} to ${coord(event.q, event.r)}`;
        return `swapped to ${coord(event.q, event.r)}`;
      }
      return 'swapped sides';
    case 'won':
      return 'won the game';
    default:
      return null;
  }
}
