// What a finished game says about itself: how it was won, the moves that swung it and each player's best moment.
// A game's UI tells it from the frame a spectator may see, so it can hold nothing a spectator could not have worked out.
import type { Frame, SeatId } from './types.ts';

/** One move worth telling. `text` names a player as `{s0}`: the shell puts in a name, or "Player 1" where names are off. */
export interface StoryMoment {
  /** The log entry it happened in, so the replay can open there. */
  seq: number;
  text: string;
}

export interface GameStory {
  /** How it was won, to follow a line that already says who: `By 6, 48 to 42`. */
  how: string;
  /** The two or three moves that swung it, in the order they were played. */
  turns: StoryMoment[];
  /** Each player's best moment. A seat may be missing. */
  best: Record<SeatId, StoryMoment>;
}

/** A story as text to show, with each `{seat}` replaced by its name. */
export const withNames = (text: string, names: Record<SeatId, string>): string => text.replace(/\{(s\d+)\}/g, (all, seat: string) => names[seat] ?? all);

/** "Player 2", or "Bot 1" for a seat a bot plays: what a picture or a story calls people who have not agreed to be named. */
export const plainNames = (frame: Pick<Frame, 'seats' | 'bots'>): Record<SeatId, string> =>
  Object.fromEntries(frame.seats.map((s, i) => [s, frame.bots.includes(s) ? `Bot ${frame.bots.indexOf(s) + 1}` : `Player ${i + 1}`]));

/** The only frame a story and a shared picture may be made from: a finished game as a spectator sees it, with no private
 * event and nobody's name but those in `names`. Null for any other frame. */
export function storyFrame(frame: Frame, names: Record<SeatId, string> = plainNames(frame)): Frame | null {
  if (frame.seat !== null || !frame.outcome) return null;
  const { seq, version, seats, bots, view, outcome, teams } = frame;
  const log = frame.log.map((e) => ({ seq: e.seq, seat: e.seat, events: e.events.filter((ev) => !ev.visibleTo) }));
  return { seq, version, seat: null, seats, bots, seatNames: names, activeSeats: [], view, legalMoves: [], log, canUndo: false, outcome, ...(teams ? { teams } : {}) };
}

/** The `count` weightiest of `moments`, in the order they were played. Between equals the later one counts for more. */
export function weightiest<M extends { seq: number; weight: number }>(moments: readonly M[], count = 3): M[] {
  return moments
    .filter((m) => m.weight > 0)
    .sort((a, b) => b.weight - a.weight || b.seq - a.seq)
    .slice(0, count)
    .sort((a, b) => a.seq - b.seq);
}
