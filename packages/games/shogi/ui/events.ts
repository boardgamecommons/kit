// Plain-text Move Log formatter for Shogi events, as players write moves down in English, and said in words. No HTML, no DOM dependencies.
import type { GameEvent, SeatId } from '@boardgamecommons/core';
import type { Ending } from '../src/index.ts';

const HOW: Record<Ending, string> = {
  checkmate: 'by checkmate',
  resigned: 'by resignation',
  stuck: 'because the other player had no move',
  entered: 'by entering',
  perpetual: 'because the other player kept giving check',
  repetition: 'the same position four times',
  long: '500 moves',
};
/** What decided the game, to follow a comma or a colon. */
export const endingWords = (how: Ending): string => HOW[how];

const nameOf = (seat: unknown, seatNames: Record<SeatId, string>) => seatNames[String(seat)] ?? 'The other player';

/** The events both forms put the same way. */
function plain(event: GameEvent, seatNames: Record<SeatId, string>): string | null {
  switch (event.type) {
    case 'resigned':
      return 'resigned';
    case 'entered':
      return `entered with ${event.points} points`;
    case 'ended': {
      const how = endingWords(event.how as Ending);
      return event.winner ? `${nameOf(event.winner, seatNames)} won ${how}` : `the game was drawn: ${how}`;
    }
    default:
      return null;
  }
}

export function describeEvent(event: GameEvent, seatNames: Record<SeatId, string>): string | null {
  return typeof event.text === 'string' ? `played ${event.text}` : plain(event, seatNames);
}

/** The same said aloud, where Bx3c+ means nothing. */
export function sayEvent(event: GameEvent, seatNames: Record<SeatId, string>): string | null {
  const check = event.check ? ', check' : '';
  if (event.type === 'dropped') return `dropped a ${event.man} on ${event.to}${check}`;
  if (event.type !== 'moved') return plain(event, seatNames);
  const took = event.taken ? ` and took a ${event.taken}` : '';
  return `moved the ${event.man} from ${event.from} to ${event.to}${took}${event.promoted ? `${took ? ',' : ''} and it became a ${event.promoted}` : ''}${check}`;
}
