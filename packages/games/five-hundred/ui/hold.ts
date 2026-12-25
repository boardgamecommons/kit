// A finished trick stays on the table for a moment. The last ends the hand, and the next is dealt in the same move, so it is read from the log.
import type { ToGame } from '@boardgamecommons/core';
import { useTrickHold } from '@boardgamecommons/presentation';
import type { LastTrick, View } from '../src/index.ts';

/** The trick that ended the hand before, while nothing has happened in this one. */
export function lastOfHand({ frame }: ToGame): LastTrick | null {
  const events = frame.log.at(-1)?.events ?? [];
  if (!events.some((e) => e.type === 'five-hundred.hand-scored')) return null;
  const won = events.find((e) => e.type === 'five-hundred.trick-won')!;
  const by = won.by as string[];
  return { winner: String(won.seat), cards: (won.cards as string[]).map((card, i) => ({ card, seat: by[i] })) };
}

/** For `useExtra`: the trick to show, or null when there is none to wait for. */
export function useLastTrick(msg: ToGame): LastTrick | null {
  const v = msg.frame.view as unknown as View;
  const trick = v.lastTrick ?? lastOfHand(msg);
  // One long run of tricks, so that the hook sees the last of a hand as it sees the others.
  const view = { handNo: 0, phase: v.phase === 'over' ? 'over' : 'play', tricksDone: v.handNo * 10 + v.tricksDone, lastTrick: trick };
  const holding = useTrickHold({ ...msg, frame: { ...msg.frame, view: view as never } });
  return holding ? trick : null;
}
