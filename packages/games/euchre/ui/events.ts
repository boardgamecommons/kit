// The Move Log's words for Euchre, and what is said aloud.
import type { GameEvent, SeatId } from '@boardgamecommons/core';
import { cardName, cardShort, SUIT_WORD } from '@boardgamecommons/presentation';
import type { HandResult } from '../src/index.ts';
import { TEAMS } from '../src/score.ts';

/** `order-alone` or `name-C`, as words. Ordering up is for `trump`, the suit turned up. */
function callWords(call: string, trump: string): string {
  if (call === 'pass') return 'passed';
  const [kind, ...rest] = call.split('-');
  return `${kind === 'order' ? `ordered up ${SUIT_WORD[trump]}` : `named ${SUIT_WORD[rest[0]]}`}${rest.at(-1) === 'alone' ? ', alone' : ''}`;
}

function words(event: GameEvent, names: Record<SeatId, string>, card: (c: string) => string): string | null {
  const who = (seat: unknown) => names[String(seat)] ?? 'Open seat';
  switch (event.type) {
    case 'euchre.call':
      return callWords(String(event.call), String(event.trump));
    case 'euchre.picked-up':
      return `${who(event.seat)} took the ${card(String(event.card))}`;
    case 'euchre.laid-away':
      return 'laid a card away';
    case 'euchre.play':
      return `played ${card(String(event.card))}`;
    case 'euchre.trick-won':
      return `${who(event.seat)} won the trick`;
    case 'euchre.hand-scored': {
      const [r, scores] = [event.result as HandResult, event.scores as Record<string, number>];
      const other = TEAMS.find((t) => t !== r.to)!;
      const did = r.to === r.team ? `${r.team} took ${r.taken} of 5` : `${r.team} took only ${r.taken} of 5 and were euchred`;
      return `Hand ${r.hand}: ${who(r.maker)} called ${SUIT_WORD[r.trump]}${r.alone ? ' alone' : ''}, and ${did}. ${r.to} +${r.points}, now ${scores[r.to]}; ${other} ${scores[other]}`;
    }
    case 'euchre.thrown-in':
      return `Hand ${event.hand} thrown in: everyone passed twice`;
    case 'euchre.deal':
      return `Hand ${event.hand} dealt by ${who(event.dealer)}, with the ${card(String(event.turned))} turned up`;
    case 'euchre.game-over':
      return `Game over: ${event.team} won`;
    default:
      return null;
  }
}

export const describeEvent = (event: GameEvent, names: Record<SeatId, string>): string | null => words(event, names, (c) => `${cardName(c)} (${cardShort(c)})`);

/** For players who hear the table. The status line and the shell say who deals and who won, so a deal is only its turned card. */
export function sayEvent(event: GameEvent, names: Record<SeatId, string>): string | null {
  if (event.type === 'euchre.game-over') return null;
  if (event.type === 'euchre.deal') return `${cardName(String(event.turned))} turned up`;
  return words(event, names, cardName)?.replaceAll('+', 'plus ') ?? null;
}
