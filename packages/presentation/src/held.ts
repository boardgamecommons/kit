// A chosen move, not yet confirmed, while other players act. The shell drops it with the frame it was chosen on, which is safe for any game.
// Where a game says the question has not changed (GameUi.decision), the table proposes it again. Pure, so node can test it.
import type { Frame, Json } from '@boardgamecommons/core';
import { indexOf } from './scene.ts';

export interface Held { seq: number; seat: string | null; decision: string | number; move: Json }
type Shown = { frame: Pick<Frame, 'seq' | 'seat' | 'legalMoves'>; pending: Json };

export const hold = ({ frame, pending }: Shown, decision: string | number | undefined): Held | null =>
  pending === null || decision === undefined ? null : { seq: frame.seq, seat: frame.seat, decision, move: pending };

/** The move to propose again on this frame, or null. On the same frame, no pending move means the player took it back. */
export const carried = (was: Held | null, { frame, pending }: Shown, decision: string | number | undefined): Json =>
  was && pending === null && was.seq !== frame.seq && was.seat === frame.seat && was.decision === decision && indexOf(frame.legalMoves, was.move) !== undefined ? was.move : null;
