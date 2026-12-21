// Shared seat-name formatting for every Kit game UI: resolves "You", the player's nickname from Frame.seatNames,
// "Bot N" (or a bot's custom name), or "Open seat", so internal seat IDs like "s0" never reach the screen.
import type { Frame, SeatId } from '@boardgamecommons/core';

export type SeatFrame = Pick<Frame, 'seat' | 'seats' | 'bots' | 'seatNames'>;

/** Human-readable display name for `seat` from `frame`. */
export function formatSeat(frame: SeatFrame, seat: SeatId): string {
  if (frame.seat === seat) return 'You';
  const custom = frame.seatNames?.[seat]?.trim();
  if (frame.bots.includes(seat)) {
    if (custom) return custom;
    const idx = frame.bots.indexOf(seat);
    return `Bot ${idx >= 0 ? idx + 1 : Number(seat.slice(1)) || 1}`;
  }
  return custom || 'Open seat';
}

/** Resolved display names for every seat at the table, suitable for `GameUi.describeEvent`. */
export function buildSeatNames(frame: SeatFrame): Record<SeatId, string> {
  return Object.fromEntries(frame.seats.map((s) => [s, formatSeat(frame, s)]));
}
