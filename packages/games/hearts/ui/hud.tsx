// The hand's progress as text: which hand, which trick, and whether hearts are broken.
import type { ToGame } from '@boardgamecommons/core';
import type { HeartsScene } from './model.ts';

export function Hud({ msg }: { scene: HeartsScene; msg: ToGame }) {
  const v = msg.frame.view as { handNo: number; phase: string; tricksDone: number; broken: boolean };
  return (
    <ul className="facts" aria-label="Hand progress">
      <li>Hand {v.handNo + 1}</li>
      <li>{v.phase === 'pass' ? 'Passing' : v.phase === 'play' ? `Trick ${v.tricksDone + 1} of 13` : 'Finished'}</li>
      {v.broken && <li>♥ Hearts broken</li>}
    </ul>
  );
}
