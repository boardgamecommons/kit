// The Move Log's words for Gin rummy, and what is said aloud.
import type { GameEvent, SeatId } from '@boardgamecommons/core';
import { cardName, cardShort } from '@boardgamecommons/presentation';
import type { HandResult } from '../src/index.ts';
import { plural } from './words.ts';

function words(event: GameEvent, names: Record<SeatId, string>, card: (c: string) => string): string | null {
  const who = (seat: unknown) => names[String(seat)] ?? 'Open seat';
  const it = () => card(String(event.card));
  switch (event.type) {
    case 'gin-rummy.pass':
      return 'passed on the first card';
    case 'gin-rummy.take':
      return `took ${it()}`;
    case 'gin-rummy.draw':
      return 'drew from the stock';
    case 'gin-rummy.drew':
      return `Your new card is ${it()}`;
    case 'gin-rummy.discard':
      return `discarded ${it()}`;
    case 'gin-rummy.knock':
      return `${event.gin ? 'went gin' : `knocked with ${event.deadwood}`}, discarding ${it()}`;
    case 'gin-rummy.lay':
      return `laid off ${it()}`;
    case 'gin-rummy.hand-over': {
      const [r, scores] = [event as unknown as HandResult, event.scores as Record<string, number>];
      if (r.winner === null) return `Hand ${r.hand}: the stock ran out, so nobody scores`;
      const how = { knock: '', gin: ' for gin', undercut: ' for an undercut', void: '' }[r.how];
      return `Hand ${r.hand}: ${who(r.winner)} +${r.points}${how}, now ${scores[r.winner]}`;
    }
    case 'gin-rummy.ready':
      return 'is ready for the next hand';
    case 'gin-rummy.deal':
      return `Hand ${event.hand}, dealt by ${who(event.dealer)}`;
    case 'gin-rummy.game-over':
      return `Game over: ${who(event.seat)} won with ${plural(Number((event.scores as Record<string, number>)[String(event.seat)]), 'point')}`;
    default:
      return null;
  }
}

export const describeEvent = (event: GameEvent, names: Record<SeatId, string>): string | null => words(event, names, (c) => `${cardName(c)} (${cardShort(c)})`);

/** For players who hear the table: card names without signs. The status line and the shell already say who won. */
export function sayEvent(event: GameEvent, names: Record<SeatId, string>): string | null {
  if (event.type === 'gin-rummy.game-over' || event.type === 'gin-rummy.ready') return null;
  return words(event, names, cardName)?.replaceAll('+', 'plus ') ?? null;
}
