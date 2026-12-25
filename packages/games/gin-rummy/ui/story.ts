// How a game of Gin rummy was won, from the hands everyone saw counted.
import { weightiest, type Frame, type GameStory, type SeatId } from '@boardgamecommons/core';
import type { HandResult, View } from '../src/index.ts';

type Moment = { seq: number; text: string; weight: number };

const DID = { knock: 'knocked', gin: 'went gin', undercut: 'undercut a knock', void: '' };

export function story(frame: Frame): GameStory {
  const { scores } = frame.view as unknown as View;
  const [won] = frame.outcome!.winners;
  const lost = frame.seats.find((s) => s !== won)!;
  const turns: Moment[] = [];
  const own: Record<SeatId, Moment[]> = Object.fromEntries(frame.seats.map((s) => [s, []]));
  for (const e of frame.log)
    for (const ev of e.events) {
      if (ev.type !== 'gin-rummy.hand-over') continue;
      const r = ev as unknown as HandResult;
      if (r.winner === null) continue;
      const what = `${DID[r.how]} for ${r.points} in hand ${r.hand}`;
      turns.push({ seq: e.seq, text: `{${r.winner}} ${what}`, weight: r.points });
      own[r.winner].push({ seq: e.seq, text: `${what[0].toUpperCase()}${what.slice(1)}`, weight: r.points });
    }
  const best: GameStory['best'] = {};
  for (const s of frame.seats) {
    const [top] = weightiest(own[s], 1);
    if (top) best[s] = { seq: top.seq, text: top.text };
  }
  return { how: `By ${scores[won] - scores[lost]}, ${scores[won]} to ${scores[lost]}`, turns: weightiest(turns).map(({ seq, text }) => ({ seq, text })), best };
}
