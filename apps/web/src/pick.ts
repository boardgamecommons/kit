// The move a player has chosen and not yet confirmed. Everything that touches it goes through here, in the order it arrives, so a move that was
// taken back or replaced can never return.
import { legalIndex, type Frame, type Json } from '@boardgamecommons/core';

/** `lapsed`: chosen on an earlier frame, and offered to the game to keep. It cannot be confirmed until the game does. */
export type Picked = { seq: number; move: Json; lapsed: boolean } | null;

/** A new frame arrived. */
export function onFrame(pick: Picked, frame: Frame): Picked {
  if (!pick || pick.seq === frame.seq) return pick;
  // An undo winds seq back, so the same number may name another position.
  if (frame.seq < pick.seq || legalIndex(frame, pick.move) < 0) return null;
  return { seq: frame.seq, move: pick.move, lapsed: true };
}

/** The game says frame `seq` still asks what the lapsed move answers (GameUi.decision). */
export const onKeep = (pick: Picked, seq: number): Picked => (pick?.lapsed && pick.seq === seq ? { ...pick, lapsed: false } : pick);

/** What to post with a frame. */
export function posted(pick: Picked, frame: Frame): { pending: Json | null; lapsed?: Json } {
  if (!pick || pick.seq !== frame.seq) return { pending: null };
  return pick.lapsed ? { pending: null, lapsed: pick.move } : { pending: pick.move };
}
