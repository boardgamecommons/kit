// Which checker is which on this screen. The rules know a turn by where it ends, so one played in another order can leave two checkers
// of a colour the other way round. Here each keeps the way its player moved it, so none of them swaps places as the turn is confirmed.
import { useRef } from 'react';
import type { Frame, ToGame } from '@boardgamecommons/core';
import type { Step } from '../src/board.ts';
import type { State } from '../src/index.ts';
import { walk, type Side } from '../src/men.ts';

/** For each side, the checker shown for each of the rules' own. */
export type Shown = number[][];
export const AS_THEY_ARE: Shown = [0, 1].map(() => Array.from({ length: 15 }, (_, i) => i));

/** The last turn finished on this screen, in the order it was played: `at` is the frame it was played from. */
export const laid: { at: number; steps: Step[] } = { at: -1, steps: [] };

/** Follows the checkers from one frame to the next. */
export function follow(shown: Shown, before: Frame, now: Frame, own: { at: number; steps: Step[] }): Shown {
  const entry = now.log.find((e) => e.seq === before.seq + 1);
  const moved = entry?.events.find((e) => e.type === 'moved');
  if (own.at !== before.seq || !moved || moved.seat !== before.seat) return shown;
  const s = before.view as unknown as State;
  const side = s.seats.indexOf(String(moved.seat)) as Side;
  const steps = (moved.steps as unknown as { from: number; to: number }[]).map(({ from, to }): Step => [from, to]);
  const [theirs, mine] = [walk(s.men, side, steps), walk(s.men, side, own.steps)];
  if (JSON.stringify(theirs.map((places) => places.map((at) => at.length))) !== JSON.stringify(mine.map((places) => places.map((at) => at.length)))) return shown;
  const next = shown.map((ids) => [...ids]);
  theirs.forEach((places, i) => places.forEach((at, point) => at.forEach((id, k) => (next[i][id] = shown[i][mine[i][point][k]]))));
  return next;
}

export function useShown({ frame }: ToGame): Shown {
  const last = useRef<{ frame: Frame; shown: Shown }>(undefined);
  if (last.current?.frame.seq !== frame.seq) last.current = { frame, shown: last.current ? follow(last.current.shown, last.current.frame, frame, laid) : AS_THEY_ARE };
  return last.current!.shown;
}
