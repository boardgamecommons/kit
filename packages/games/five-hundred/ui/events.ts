// The Move Log's words for 500, and what is said aloud.
import type { GameEvent, SeatId } from '@boardgamecommons/core';
import { cardName, cardShort, SUIT_WORD } from '@boardgamecommons/presentation';
import type { HandResult } from '../src/index.ts';
import { isMisere, levelOf } from '../src/score.ts';
import { bidName, score, signed, spoken } from './words.ts';

type Say = { card(c: string): string; points(n: number): string; total(n: number): string };

function words(event: GameEvent, names: Record<SeatId, string>, say: Say): string | null {
  const who = (seat: unknown) => names[String(seat)] ?? 'Open seat';
  /** A pair goes by its name, and a player on their own by theirs. */
  const side = (s: string) => (s === 'Gold' || s === 'Silver' ? s : who(s));
  switch (event.type) {
    case 'five-hundred.call':
      return event.call === 'pass' ? 'passed' : `bid ${bidName(String(event.call))}`;
    case 'five-hundred.took-kitty':
      return `${who(event.seat)} won the bidding with ${bidName(String(event.bid))} and took the kitty`;
    case 'five-hundred.laid-away':
      return 'laid three cards away';
    case 'five-hundred.named-joker':
      return `made the joker the highest of ${SUIT_WORD[String(event.suit)]}`;
    case 'five-hundred.play':
      return `played ${say.card(String(event.card))}${event.as ? ` as ${SUIT_WORD[String(event.as)]}` : ''}`;
    case 'five-hundred.trick-won':
      return `${who(event.seat)} won the trick`;
    case 'five-hundred.hand-scored': {
      const [r, scores] = [event.result as HandResult, event.scores as Record<string, number>];
      const did = isMisere(r.bid) ? (r.made ? 'took no tricks' : 'took a trick') : r.made ? `took ${r.taken} of 10` : `took only ${r.taken} of the ${levelOf(r.bid)} needed`;
      const order = [r.side, ...Object.keys(scores).filter((s) => s !== r.side)];
      return `Hand ${r.hand}: ${who(r.bidder)} bid ${bidName(r.bid)}, and ${r.side === r.bidder ? '' : `${r.side} `}${did}. ${order.map((s) => `${side(s)} ${r.points[s] ? `${say.points(r.points[s])}, now ` : ''}${say.total(scores[s])}`).join('; ')}`;
    }
    case 'five-hundred.thrown-in':
      return `Hand ${event.hand} thrown in: everyone passed`;
    case 'five-hundred.deal':
      return `Hand ${event.hand} dealt by ${who(event.dealer)}`;
    case 'five-hundred.game-over':
      return `Game over: ${(event.won as string[]).map(side).join(' and ')} won`;
    default:
      return null;
  }
}

export const describeEvent = (event: GameEvent, names: Record<SeatId, string>): string | null =>
  words(event, names, { card: (c) => (c === 'X' ? 'the joker' : `${cardName(c)} (${cardShort(c)})`), points: signed, total: score });

/** For players who hear the table. The status line and the shell say who deals and who won. */
export function sayEvent(event: GameEvent, names: Record<SeatId, string>): string | null {
  if (event.type === 'five-hundred.game-over' || event.type === 'five-hundred.deal') return null;
  return words(event, names, { card: (c) => (c === 'X' ? 'the joker' : cardName(c)), points: (n) => (n > 0 ? `plus ${n}` : spoken(n)), total: spoken });
}
