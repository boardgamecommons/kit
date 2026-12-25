// How a game of bridge was won, from the contracts, the tricks and the scores everyone saw.
import { weightiest, type Frame, type GameStory, type SeatId } from '@boardgamecommons/core';
import type { HandResult } from '../src/index.ts';
import { TEAMS, levelOf } from '../src/score.ts';
import { contractName, ending, plural } from './words.ts';

type Moment = { seq: number; text: string; weight: number };

export function story(frame: Frame): GameStory {
  const { winners, teamScores = {} } = frame.outcome!;
  const sideOf = (s: SeatId): string => TEAMS[frame.seats.indexOf(s) % 2];
  const swings: Moment[] = [];
  const top: Record<SeatId, Moment[]> = Object.fromEntries(frame.seats.map((s) => [s, []]));
  let taken: Record<SeatId, number> = {};
  for (const e of frame.log)
    for (const ev of e.events) {
      if (ev.type === 'bridge.trick-won') taken[String(ev.seat)] = (taken[String(ev.seat)] ?? 0) + 1;
      if (ev.type !== 'bridge.hand-scored') continue;
      const r = ev.result as HandResult;
      if (r.contract && r.declarer && r.side) {
        const at = `in hand ${r.hand}`;
        const name = contractName(r.contract);
        const down = levelOf(r.contract.bid) + 6 - r.taken;
        // The side the contract went to. The other may have had more for its honours.
        const to = down > 0 ? TEAMS.find((s) => s !== r.side)! : r.side;
        const points = r.points[to];
        swings.push({ seq: e.seq, text: `{${r.declarer}} played ${name} ${at}, ${ending(r.contract, r.taken)}: ${points} to ${to}`, weight: points });
        for (const s of frame.seats) {
          const own = taken[s] ?? 0;
          if (s === r.declarer && down <= 0) top[s].push({ seq: e.seq, text: `Made ${name} ${at}`, weight: r.points[r.side] + own });
          else if (sideOf(s) !== r.side && down > 0) top[s].push({ seq: e.seq, text: `${own ? `Took ${plural(own, 'trick')}` : 'Helped'} to beat ${name} ${at}`, weight: points * 0.8 + own * 10 });
          else if (own) top[s].push({ seq: e.seq, text: `Took ${plural(own, 'trick')} ${at}`, weight: own * 5 });
        }
      }
      taken = {};
    }
  const best: GameStory['best'] = {};
  for (const s of frame.seats) {
    const [first] = weightiest(top[s], 1);
    if (first) best[s] = { seq: first.seq, text: first.text };
  }
  const won = sideOf(winners[0]);
  const lost = TEAMS.find((s) => s !== won)!;
  const how = winners.length > 2 ? `Level at ${teamScores[won]} each` : `Scored ${teamScores[won]}, against ${teamScores[lost]}`;
  return { how, turns: weightiest(swings).map(({ seq, text }) => ({ seq, text })), best };
}
