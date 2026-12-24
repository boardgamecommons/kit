// The characters that sit at a table's seats. Only their ids live here: a room can check one without knowing how it looks.
import type { SeatId } from './types.ts';

/** Every figure a player can have. An id is never reused or removed: a seat, a browser or a finished table may have kept it. */
export const FIGURE_IDS = ['penny', 'deuce', 'dogear', 'sleeper', 'sidestep', 'vigil', 'inky', 'dash', 'latch', 'mica', 'hinge', 'ante'] as const;
export type FigureId = (typeof FIGURE_IDS)[number];

export const isFigureId = (id: unknown): id is FigureId => (FIGURE_IDS as readonly unknown[]).includes(id);

/** The figure at `seat`: the one its player chose, else the one that goes with its place at the table. */
export function figureOf(seats: readonly SeatId[], seat: SeatId, chosen?: Readonly<Record<SeatId, string>>): FigureId {
  const own = chosen?.[seat];
  if (isFigureId(own)) return own;
  return FIGURE_IDS[Math.max(0, seats.indexOf(seat)) % FIGURE_IDS.length];
}
