// How a game of Euchre was won, from the calls, the tricks and the scores everyone saw.
import { weightiest, type Frame, type GameStory, type SeatId } from '@boardgamecommons/core';
import { SUIT_WORD } from '@boardgamecommons/presentation';
import type { HandResult } from '../src/index.ts';
import { TEAMS } from '../src/score.ts';

type Moment = { seq: number; text: string; weight: number };
type Hand = { seq: number; taken: Record<SeatId, number>; result: HandResult };

function handsOf(frame: Frame): Hand[] {
  const hands: Hand[] = [];
  let taken: Hand['taken'] = {};
  for (const e of frame.log)
    for (const ev of e.events) {
      if (ev.type === 'euchre.trick-won') taken[String(ev.seat)] = (taken[String(ev.seat)] ?? 0) + 1;
      if (ev.type !== 'euchre.hand-scored') continue;
      hands.push({ seq: e.seq, taken, result: ev.result as HandResult });
      taken = {};
    }
  return hands;
}

export function story(frame: Frame): GameStory {
  const { winners, teamScores = {} } = frame.outcome!;
  const pair = (team: string) => frame.seats.filter((_, i) => TEAMS[i % 2] === team);
  const both = (team: string) => pair(team).map((s) => `{${s}}`).join(' and ');

  const swings: Moment[] = [];
  const top: Record<SeatId, Moment[]> = Object.fromEntries(frame.seats.map((s) => [s, []]));
  for (const { seq, taken, result: r } of handsOf(frame)) {
    const [at, euchred, trump] = [`in hand ${r.hand}`, r.to !== r.team, SUIT_WORD[r.trump]];
    // A hand that only makes its point is told when little else happened. A euchre also costs the makers theirs, so it outweighs all five tricks.
    const weight = euchred ? 30 : r.points === 1 ? 1 : r.points * 10;
    const does = euchred ? `euchred ${r.alone ? `{${r.maker}}, who went alone,` : both(r.team)}` : r.points === 1 ? `made ${trump}` : `took all five tricks${r.alone ? ' alone' : ''}`;
    swings.push({ seq, text: `${r.alone && !euchred ? `{${r.maker}}` : both(r.to)} ${does} ${at}`, weight });
    for (const s of frame.seats) {
      const own = taken[s] ?? 0;
      const tricks = `${own} trick${own === 1 ? '' : 's'}`;
      if (s === r.maker && !euchred) top[s].push({ seq, text: `Called ${trump}${r.alone ? ' alone' : ''} and ${r.points === 1 ? 'made it' : 'took all five tricks'} ${at}`, weight: weight + own });
      else if (own) top[s].push({ seq, text: `Took ${tricks} ${euchred && pair(r.to).includes(s) ? 'in a euchre ' : ''}${at}`, weight: own + (euchred && pair(r.to).includes(s) ? 10 : 0) });
    }
  }
  const best: GameStory['best'] = {};
  for (const s of frame.seats) {
    const [first] = weightiest(top[s], 1);
    if (first) best[s] = { seq: first.seq, text: first.text };
  }

  const won = TEAMS.find((t) => pair(t).includes(winners[0]))!;
  const [high, low] = [teamScores[won], teamScores[TEAMS.find((t) => t !== won)!]];
  return { how: `By ${high - low}, ${high} to ${low}`, turns: weightiest(swings).map(({ seq, text }) => ({ seq, text })), best };
}
