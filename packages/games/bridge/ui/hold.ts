// A finished trick stays on the table for a moment. The last of a hand does too, before the four hands are laid open.
import type { ToGame } from '@boardgamecommons/core';
import { useTrickHold } from '@boardgamecommons/presentation';
import type { View } from '../src/index.ts';

/** For `useExtra`: true while the last trick is still on show. */
export function useHold(msg: ToGame): boolean {
  const v = msg.frame.view as unknown as View;
  return useTrickHold({ ...msg, frame: { ...msg.frame, view: { ...v, phase: 'play' } as never } });
}
