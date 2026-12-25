// Plain-text Move Log formatter for Chinese Chess events, as the World Xiangqi Federation writes moves, and said in words. No HTML, no DOM
// dependencies.
import type { GameEvent, SeatId } from '@boardgamecommons/core';
import type { Ending } from '../src/index.ts';

const HOW: Record<Ending, string> = {
  checkmate: 'by checkmate',
  stalemate: 'because the other player had no move left',
  resigned: 'by resignation',
  'perpetual-check': 'because the other player kept giving check',
  'perpetual-chase': 'because the other player kept chasing the same piece',
  agreed: 'by agreement',
  repeated: 'the same position three times',
  fifty: 'fifty moves each with nothing taken',
  dead: 'neither side has a piece left that can cross the river',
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
    case 'resigned':
      return 'resigned';
    case 'ended': {
      const how = event.how as Ending;
      if (event.winner) return `${nameOf(event.winner, seatNames)} won ${endingWords(how)}`;
      return how === 'agreed' ? 'the game was drawn by agreement' : `the game was drawn: ${endingWords(how)}`;
    }
    default:
      return null;
  }
}

export function describeEvent(event: GameEvent, seatNames: Record<SeatId, string>): string | null {
  return typeof event.written === 'string' ? `played ${event.written}${event.check ? ', check' : ''}` : plain(event, seatNames);
}

/** A written move in words: which piece, and where it goes. `C2=5` is "the cannon on file 2 across to file 5". */
export function moveWords(written: string, man: string): string {
  const leaps = ['horse', 'elephant', 'advisor'].includes(man);
  const [way, far] = written.slice(-2);
  const goes = way === '=' ? `across to file ${far}` : `${way === '+' ? 'forward' : 'back'} ${leaps ? `to file ${far}` : far}`;
  // `+C` and `-C` are the front and the rear one of two on a file. `36` is the third soldier on file 6. Otherwise it is a letter and a file.
  const [first, second] = written;
  if (first === '+' || first === '-') return `the ${first === '+' ? 'front' : 'rear'} ${man} ${goes}`;
  const which = /\d/.test(first) ? `${['first', 'second', 'third', 'fourth', 'fifth'][Number(first) - 1]} ` : '';
  return `the ${which}${man} on file ${second} ${goes}`;
}

/** The same said aloud, where C2=5 means nothing. */
export function sayEvent(event: GameEvent, seatNames: Record<SeatId, string>): string | null {
  if (typeof event.written !== 'string') return plain(event, seatNames);
  const taken = event.taken ? ` and took ${/^[ae]/.test(String(event.taken)) ? 'an' : 'a'} ${event.taken}` : '';
  return `moved ${moveWords(event.written, String(event.man))}${taken}${event.check ? ', check' : ''}`;
}
