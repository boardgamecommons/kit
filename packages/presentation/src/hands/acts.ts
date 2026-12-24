// What the figures do as a hand does something: whose, which act, and who it is for.
import type { SeatId } from '@boardgamecommons/core';
import type { ActId } from '../figures/rig.ts';
import type { HandShown } from './touch.ts';

/** Nothing for a finger resting on the table, which is told many times over, or for a hand held up, which may never be met. A shake is the
 * table's own doing, so it moves every figure and is not here. */
export function actsFor(seat: SeatId, m: HandShown): [who: SeatId, act: ActId, to?: SeatId][] {
  if (m.t === 'knock' || m.t === 'wave') return [[seat, m.t]];
  if (m.t === 'nudge') return [[seat, 'point', m.to]];
  if (m.t === 'five') return [[seat, 'high-five', m.with], [m.with, 'high-five', seat]];
  return [];
}
