// What happens at each seat, worked out from frames, and the figures now at the table, so other code can ask one to do something.
// This loads with the table, so it holds nothing that draws.
import type { Frame, SeatId } from '@boardgamecommons/core';
import { formatSeat } from '../seat.ts';
import type { ActId, FigureState, Point } from './rig.ts';

type Told = Pick<Frame, 'seq' | 'seat' | 'seats' | 'bots' | 'seatNames' | 'activeSeats' | 'log' | 'outcome'>;

/** Whether someone, or a bot, sits here. An open seat has no figure. */
export const seated = (f: Told, seat: SeatId): boolean => f.seats.includes(seat) && formatSeat(f, seat) !== 'Open seat';

export const stateOf = (f: Told, seat: SeatId): FigureState => (!f.outcome && f.activeSeats.includes(seat) ? 'turn' : 'here');

/** What each figure does as `next` follows `prev`: whoever moved plays, and a finished game is won and lost. Nothing for the first frame,
 * so opening a table doesn't act out its past, or when an undo takes the table back. */
export function actsBetween(prev: Told | null, next: Told): [SeatId, ActId][] {
  if (!prev || next.seq <= prev.seq) return [];
  if (next.outcome && !prev.outcome) {
    const { winners } = next.outcome;
    return next.seats.map((seat) => [seat, winners.includes(seat) ? 'win' : 'lose']);
  }
  return [...new Set(next.log.filter((e) => e.seq > prev.seq).map((e) => e.seat))].map((seat) => [seat, 'play']);
}

type Actor = (act: ActId, towards?: Point) => void;
type Talker = (level: number) => void;
const actors = new Map<SeatId, { act: Actor; talk?: Talker }>();

/** Puts a figure at a seat, and returns what takes it away. */
export function takeSeat(seat: SeatId, act: Actor, talk?: Talker): () => void {
  const mine = { act, talk };
  actors.set(seat, mine);
  return () => {
    if (actors.get(seat) === mine) actors.delete(seat);
  };
}

/** Has the figure at a seat do something. `towards` is a point on the page. Nothing happens at a seat with no figure. */
export function perform(seat: SeatId, act: ActId, { towards }: { towards?: Point } = {}): void {
  actors.get(seat)?.act(act, towards);
}

/** Moves the figure at a seat to its player's voice, 0 to 1. 0 when it ends. */
export function talk(seat: SeatId, level: number): void {
  actors.get(seat)?.talk?.(level);
}
