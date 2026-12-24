// How a game of Dominoes was won, from the tiles played and the scores everyone saw.
import { weightiest, type Frame, type GameStory, type SeatId } from '@boardgamecommons/core';
import type { HandResult, View } from '../src/index.ts';

type Moment = { seq: number; text: string; weight: number };

export function story(frame: Frame): GameStory {
  const { sides, scores, house } = frame.view as unknown as View;
  const { winners } = frame.outcome!;
  const team = (side: string) => frame.seats.filter((s) => sides[s] === side);
  const both = (side: string) => team(side).map((s) => `{${s}}`).join(' and ');

  const swings: Moment[] = [];
  const top: Record<SeatId, Moment[]> = Object.fromEntries(frame.seats.map((s) => [s, []]));
  let hand = 1;
  for (const e of frame.log)
    for (const ev of e.events) {
      if (ev.type === 'dominoes.scored') {
        const [seat, points] = [String(ev.seat), Number(ev.points)];
        swings.push({ seq: e.seq, text: `{${seat}} made ${points} from the ends in hand ${hand}`, weight: points });
        top[seat].push({ seq: e.seq, text: `Made ${points} from the ends in hand ${hand}`, weight: points });
      }
      if (ev.type !== 'dominoes.hand-over') continue;
      const r = ev.result as HandResult;
      hand = r.hand + 1;
      if (r.side === null) continue;
      const how = r.out === null ? 'won a blocked hand' : 'went out';
      swings.push({ seq: e.seq, text: `${r.out === null ? both(r.side) : `{${r.out}}`} ${how} for ${r.points} in hand ${r.hand}`, weight: r.points });
      for (const s of r.out === null ? team(r.side) : [r.out]) top[s].push({ seq: e.seq, text: `${r.out === null ? 'Won a blocked hand' : 'Went out'} for ${r.points} in hand ${r.hand}`, weight: r.points });
    }
  const best: GameStory['best'] = {};
  for (const s of frame.seats) {
    const [first] = weightiest(top[s], 1);
    if (first) best[s] = { seq: first.seq, text: first.text };
  }

  const won = sides[winners[0]];
  const next = Math.max(...Object.keys(scores).filter((s) => s !== won).map((s) => scores[s]));
  const kind = { draw: 'Draw', block: 'Block', fives: 'Fives' }[house.rules];
  return { how: `${kind}, by ${scores[won] - next}: ${scores[won]} to ${next}`, turns: weightiest(swings).map(({ seq, text }) => ({ seq, text })), best };
}
