// Plain-text Move Log formatter for Draughts events, in the numbers draughts players use. No HTML, no DOM dependencies.
import type { GameEvent, SeatId } from '@boardgamecommons/core';

const numbers = (v: unknown): number[] => (Array.isArray(v) ? v.map(Number) : []);
export const DRAWN: Record<string, string> = {
  repeat: 'The same position came up three times',
  quiet: 'Too many turns went by with only kings moving',
  few: 'The lone king held out',
};

export function describeEvent(event: GameEvent, _seatNames: Record<SeatId, string>): string | null {
  if (event.type === 'moved') {
    const [path, taken] = [numbers(event.path), numbers(event.taken)];
    return `${taken.length ? `took ${taken.length}, ${path.join('×')}` : `moved ${path.join('–')}`}${event.crowned ? ', and crowned a king' : ''}`;
  }
  if (event.type === 'won') return event.why === 'cleared' ? 'took the last man' : 'left the other player no move';
  if (event.type === 'drawn') return `${DRAWN[String(event.why)] ?? 'Nobody won'}, so it is a draw`;
  return null;
}

/** The same move said aloud. */
export function sayEvent(event: GameEvent, seatNames: Record<SeatId, string>): string | null {
  if (event.type !== 'moved') return describeEvent(event, seatNames);
  const [path, taken] = [numbers(event.path), numbers(event.taken)];
  const on = path.slice(1);
  return `${taken.length ? `took ${taken.length}, from ${path[0]} to ${on.join(', then ')}` : `moved from ${path[0]} to ${on[0]}`}${event.crowned ? ', and crowned a king' : ''}`;
}
