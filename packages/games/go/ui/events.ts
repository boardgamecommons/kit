// Plain-text Move Log formatter for Go events. No HTML, no DOM dependencies.
import type { GameEvent, SeatId } from '@boardgamecommons/core';

export const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

export function describeEvent(event: GameEvent, seatNames: Record<SeatId, string>): string | null {
  const at = typeof event.at === 'string' ? event.at : null;
  switch (event.type) {
    case 'placed':
      return at && `placed at ${at}${Number(event.taken) > 0 ? ` and took ${plural(Number(event.taken), 'stone')}` : ''}`;
    case 'passed':
      return 'passed';
    case 'counting':
      return 'the count began';
    case 'marked':
      return at && `marked ${plural(Number(event.stones), 'stone')} at ${at} ${event.dead ? 'dead' : 'alive'}`;
    case 'agreed':
      return 'agreed to the count';
    case 'resumed':
      return 'chose to play on';
    case 'won':
      return `${seatNames[String(event.seat)] ?? 'The other player'} won by ${event.by}`;
    default:
      return null;
  }
}
