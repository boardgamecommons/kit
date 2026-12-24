// What happened at the table, for players who hear it: every other player's move, and what your own move led to.
import type { Frame, GameEvent, SeatId } from '@boardgamecommons/core';
import { buildSeatNames } from './seat.ts';

type Describe = (event: GameEvent, seatNames: Record<SeatId, string>) => string | null;

/** The moves in `next` that `prev` did not have, in words. Empty when there is nothing new. After a long gap, such as a lost
 * connection, only the last round is said: one move for each seat. */
export function newMoves(prev: Frame | null, next: Frame, describe: Describe): string {
  if (!prev || next.seq <= prev.seq) return '';
  const had = prev.log.at(-1)?.seq ?? -1;
  const names = buildSeatNames(next);
  return next.log
    .filter((e) => e.seq > had)
    .slice(-next.seats.length)
    .flatMap((entry) => {
      // The first event is the move itself. The rest say for themselves whom they concern.
      const [move, ...led] = entry.events.map((e) => describe(e, names));
      const mine = entry.seat === next.seat;
      return [!mine && move ? `${names[entry.seat] ?? entry.seat} ${move}` : null, ...led];
    })
    .filter(Boolean)
    .map((said) => `${said}.`)
    .join(' ');
}
