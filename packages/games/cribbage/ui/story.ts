// How a game of Cribbage was won, from the scores everyone saw pegged.
import { weightiest, type Frame, type GameStory, type SeatId } from '@boardgamecommons/core';
import type { View } from '../src/index.ts';
import type { Step } from '../src/score.ts';
import { stepName } from './words.ts';

type Moment = { seq: number; text: string; weight: number };

const NAMED: Record<string, string> = { hand: 'a hand', crib: 'a crib' };

export function story(frame: Frame): GameStory {
  const v = frame.view as unknown as View;
  const { winners } = frame.outcome!;
  const swings: Moment[] = [];
  const own: Record<SeatId, Moment[]> = Object.fromEntries(frame.seats.map((s) => [s, []]));
  let deal = 1;
  for (const e of frame.log)
    for (const ev of e.events) {
      if (ev.type === 'cribbage.deal') deal = Number(ev.deal);
      if (ev.type !== 'cribbage.scored') continue;
      const [seat, points, as] = [String(ev.seat), Number(ev.points), String(ev.as)];
      const what = NAMED[as] ? `counted ${NAMED[as]} of ${points}` : as === 'muggins' ? `took ${points} by muggins` : `pegged ${points} with ${(ev.steps as Step[]).map((s) => `a ${stepName(s).toLowerCase()}`).join(' and ')}`;
      // Points in play and by muggins are harder won than the ones in the cards.
      const weight = points * (NAMED[as] ? 1 : 2);
      swings.push({ seq: e.seq, text: `{${seat}} ${what} in deal ${deal}`, weight });
      own[seat].push({ seq: e.seq, text: `${what[0].toUpperCase()}${what.slice(1)} in deal ${deal}`, weight });
    }
  const best: GameStory['best'] = {};
  for (const s of frame.seats) {
    const [top] = weightiest(own[s], 1);
    if (top) best[s] = { seq: top.seq, text: top.text };
  }
  const won = v.sides[winners[0]];
  const next = Math.max(...Object.entries(v.scores).filter(([s]) => s !== won).map(([, n]) => n));
  return { how: `By ${v.scores[won] - next}, ${v.scores[won]} to ${next}`, turns: weightiest(swings).map(({ seq, text }) => ({ seq, text })), best };
}
