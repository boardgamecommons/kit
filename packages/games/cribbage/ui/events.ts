// The Move Log's words for Cribbage, and what is said aloud.
import type { GameEvent, SeatId } from '@boardgamecommons/core';
import { cardName, cardShort } from '@boardgamecommons/presentation';
import type { Step } from '../src/score.ts';
import { plural, stepName, whose } from './words.ts';

function words(event: GameEvent, names: Record<SeatId, string>, card: (c: string) => string): string | null {
  const who = (seat: unknown) => names[String(seat)] ?? 'Open seat';
  const points = Number(event.points);
  const steps = (event.steps ?? []) as Step[];
  const hand = `${whose(who(event.seat))} ${event.crib ? 'crib' : 'hand'}`;
  switch (event.type) {
    case 'cribbage.discarded':
      return 'chose cards for the crib';
    case 'cribbage.cut':
      return `The starter is ${card(String(event.card))}${points ? `: ${who(event.seat)} +${points} for his heels` : ''}`;
    case 'cribbage.play':
      return `played ${card(String(event.card))} for ${event.count}`;
    case 'cribbage.go':
      return `${who(event.seat)} said go`;
    case 'cribbage.scored':
      // The count of a hand has its own line.
      if (event.as === 'hand' || event.as === 'crib') return null;
      return `${who(event.seat)} +${points}, ${event.as === 'muggins' ? 'muggins' : steps.map((s) => stepName(s).toLowerCase()).join(' and ')}`;
    case 'cribbage.counted': {
      const claimed = typeof event.claimed === 'number' && event.claimed !== points ? `, claimed as ${event.claimed}` : '';
      return `Counted ${hand}: ${points}${steps.length ? ` (${steps.map((s) => `${stepName(s).toLowerCase()} ${s.points}`).join(', ')})` : ''}${claimed}`;
    }
    case 'cribbage.claimed':
      return `claimed ${points} for the ${event.crib ? 'crib' : 'hand'}`;
    case 'cribbage.answered':
      return 'answered the claim';
    case 'cribbage.ready':
      return 'is ready for the next deal';
    case 'cribbage.deal':
      return `Deal ${event.deal}, by ${who(event.dealer)}`;
    case 'cribbage.game-over':
      return `Game over: ${who(event.seat)} pegged out`;
    default:
      return null;
  }
}

export const describeEvent = (event: GameEvent, names: Record<SeatId, string>): string | null => words(event, names, (c) => `${cardName(c)} (${cardShort(c)})`);

/** For players who hear the table: card names without signs, and each hand's total without its parts, which its tab says. */
export function sayEvent(event: GameEvent, names: Record<SeatId, string>): string | null {
  if (event.type === 'cribbage.game-over' || event.type === 'cribbage.ready') return null;
  if (event.type === 'cribbage.counted') return `${names[String(event.seat)] ?? 'Open seat'}, ${event.crib ? 'crib' : 'hand'}: ${plural(Number(event.points), 'point')}`;
  return words(event, names, cardName)?.replaceAll('+', 'plus ') ?? null;
}
