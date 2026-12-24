// Plain-text Move Log formatter for Reversi events. No HTML, no DOM dependencies.
import type { GameEvent, SeatId } from '@boardgamecommons/core';

export function describeEvent(event: GameEvent, seatNames: Record<SeatId, string>): string | null {
  if (event.type === 'placed' && typeof event.x === 'number' && typeof event.y === 'number') return `placed at ${'abcdefgh'[event.x]}${event.y + 1} and turned ${event.turned}`;
  if (event.type === 'skipped') return `${seatNames[String(event.seat)] ?? 'The other player'} had no move`;
  if (event.type === 'ended' && Array.isArray(event.discs)) return `the game ended ${event.discs[0]} to ${event.discs[1]}`;
  return null;
}
