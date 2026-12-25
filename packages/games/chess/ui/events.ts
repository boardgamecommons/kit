// Plain-text Move Log formatter for Chess events, written in standard notation and said in words. No HTML, no DOM dependencies.
import type { GameEvent, SeatId } from '@boardgamecommons/core';
import type { Ending } from '../src/index.ts';

const HOW: Record<Ending, string> = {
  checkmate: 'by checkmate',
  resigned: 'by resignation',
  stalemate: 'by stalemate',
  agreed: 'by agreement',
  threefold: 'the same position three times',
  fifty: 'fifty moves with nothing taken and no pawn moved',
  fivefold: 'the same position five times',
  'seventy-five': 'seventy-five moves with nothing taken and no pawn moved',
  dead: 'neither side has enough left to give mate',
};
/** What decided the game, to follow a comma or a colon. */
export const endingWords = (how: Ending): string => HOW[how];

const nameOf = (seat: unknown, seatNames: Record<SeatId, string>) => seatNames[String(seat)] ?? 'The other player';

/** The events both forms put the same way. */
function plain(event: GameEvent, seatNames: Record<SeatId, string>): string | null {
  switch (event.type) {
    case 'offered':
      return 'offered a draw';
    case 'declined':
      return `${nameOf(event.seat, seatNames)} declined the draw`;
    case 'accepted':
      return 'accepted the draw';
    case 'claimed':
      return 'claimed a draw';
    case 'resigned':
      return 'resigned';
    case 'ended': {
      const how = event.how as Ending;
      if (event.winner) return `${nameOf(event.winner, seatNames)} won ${endingWords(how)}`;
      return how === 'agreed' || how === 'stalemate' ? `the game was drawn ${endingWords(how)}` : `the game was drawn: ${endingWords(how)}`;
    }
    default:
      return null;
  }
}

export function describeEvent(event: GameEvent, seatNames: Record<SeatId, string>): string | null {
  return event.type === 'moved' && typeof event.san === 'string' ? `played ${event.san}` : plain(event, seatNames);
}

/** The same said aloud, where Nxf3+ means nothing. */
export function sayEvent(event: GameEvent, seatNames: Record<SeatId, string>): string | null {
  if (event.type !== 'moved') return plain(event, seatNames);
  const check = String(event.san).endsWith('#') ? ', checkmate' : event.check ? ', check' : '';
  if (event.castled) return `castled on the ${event.castled}’s side${check}`;
  const took = event.taken ? ` and took a ${event.taken}${event.passing ? ' in passing' : ''}` : '';
  return `moved the ${event.man} from ${event.from} to ${event.to}${took}${event.becomes ? `${took ? ',' : ''} and it became a ${event.becomes}` : ''}${check}`;
}
