// How a game of 500 was won, from the bids, the tricks and the scores everyone saw.
import { weightiest, type Frame, type GameStory, type SeatId } from '@boardgamecommons/core';
import type { HandResult } from '../src/index.ts';
import { MISERE, TARGET, TEAMS, isMisere } from '../src/score.ts';
import { bidName, plural, score } from './words.ts';

type Moment = { seq: number; text: string; weight: number };

export function story(frame: Frame): GameStory {
  const { winners, teamScores, scores = {} } = frame.outcome!;
  const pairs = teamScores !== undefined;
  const totals = teamScores ?? scores;
  const sideOf = (s: SeatId): string => (pairs ? TEAMS[frame.seats.indexOf(s) % 2] : s);

  const swings: Moment[] = [];
  const top: Record<SeatId, Moment[]> = Object.fromEntries(frame.seats.map((s) => [s, []]));
  let taken: Record<SeatId, number> = {};
  for (const e of frame.log)
    for (const ev of e.events) {
      if (ev.type === 'five-hundred.trick-won') taken[String(ev.seat)] = (taken[String(ev.seat)] ?? 0) + 1;
      if (ev.type !== 'five-hundred.hand-scored') continue;
      const r = ev.result as HandResult;
      const at = `in hand ${r.hand}`;
      const points = r.points[r.side];
      const all = !isMisere(r.bid) && r.taken === 10;
      swings.push({ seq: e.seq, text: `{${r.bidder}} ${r.made ? 'made' : 'fell short in'} ${bidName(r.bid)} ${at}, ${points > 0 ? 'for' : 'and lost'} ${Math.abs(points)}`, weight: Math.abs(points) });
      for (const s of frame.seats) {
        const own = taken[s] ?? 0;
        if (s === r.bidder && r.made) top[s].push({ seq: e.seq, text: `Bid ${bidName(r.bid)} and ${all ? 'took all ten tricks' : 'made it'} ${at}`, weight: points + own });
        else if (sideOf(s) !== r.side && !r.made) {
          // In a misere the trick that matters is the one the bidder took.
          top[s].push({ seq: e.seq, text: isMisere(r.bid) ? `Helped break ${r.bid === MISERE ? 'a misère' : 'an open misère'} ${at}` : `${own ? `Took ${plural(own, 'trick')}` : 'Helped'} to stop ${bidName(r.bid)} ${at}`, weight: 60 + own * 10 });
        } else if (own) top[s].push({ seq: e.seq, text: `Took ${plural(own, 'trick')} ${at}`, weight: own * 10 });
      }
      taken = {};
    }
  const best: GameStory['best'] = {};
  for (const s of frame.seats) {
    const [first] = weightiest(top[s], 1);
    if (first) best[s] = { seq: first.seq, text: first.text };
  }

  const won = sideOf(winners[0]);
  const others = Object.keys(totals).filter((s) => s !== won);
  // A game may end because somebody fell to the bottom, not because anybody reached the top.
  const lost = others.find((s) => totals[s] <= -TARGET);
  const how = lost ? `${pairs ? lost : `{${lost}}`} fell to ${score(totals[lost])}` : `Reached ${totals[won]}, against ${others.map((s) => score(totals[s])).join(' and ')}`;
  return { how, turns: weightiest(swings).map(({ seq, text }) => ({ seq, text })), best };
}
