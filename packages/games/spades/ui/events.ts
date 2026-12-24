// The Move Log's words for Spades, and what is said aloud.
import type { GameEvent, SeatId } from '@boardgamecommons/core';
import { cardName, cardShort } from '@boardgamecommons/presentation';
import type { SideResult } from '../src/score.ts';

const signed = (n: number) => `${n < 0 ? '−' : '+'}${Math.abs(n)}`;
const score = (n: number) => String(n).replace('-', '−');

function words(event: GameEvent, names: Record<SeatId, string>, card: (c: string) => string): string | null {
  const who = (seat: unknown) => names[String(seat)] ?? 'Open seat';
  switch (event.type) {
    case 'spades.bid':
      return event.tricks ? `bid ${event.tricks}` : 'bid nil';
    case 'spades.play':
      return `played ${card(String(event.card))}`;
    case 'spades.trick-won':
      return `${who(event.seat)} won the trick`;
    case 'spades.hand-scored': {
      const [result, scores] = [event.result as Record<string, SideResult>, event.scores as Record<string, number>];
      const pairs = Object.entries(result).map(([pair, r]) => {
        const parts = [`${r.taken} of ${r.bid}`, ...(r.nil ? [`nil ${signed(r.nil)}`] : []), ...(r.penalty ? [`ten bags −${r.penalty}`] : [])];
        return `${pair} ${signed(r.points)} (${parts.join(', ')}), now ${score(scores[pair])}`;
      });
      return `Hand ${event.hand}: ${pairs.join('; ')}`;
    }
    case 'spades.deal':
      return `Hand ${event.hand} dealt by ${who(event.dealer)}`;
    case 'spades.game-over':
      return `Game over: ${event.team} won`;
    default:
      return null;
  }
}

export const describeEvent = (event: GameEvent, names: Record<SeatId, string>): string | null => words(event, names, (c) => `${cardName(c)} (${cardShort(c)})`);

/** For players who hear the table. The status line and the shell say who deals and who won. */
export const sayEvent = (event: GameEvent, names: Record<SeatId, string>): string | null =>
  event.type === 'spades.deal' || event.type === 'spades.game-over' ? null : (words(event, names, cardName)?.replaceAll('−', 'minus ').replaceAll('+', 'plus ') ?? null);
