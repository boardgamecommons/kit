// How a game of Spades was won, from the bids, the tricks and the scores everyone saw.
import { weightiest, type Frame, type GameStory, type SeatId } from '@boardgamecommons/core';
import { TEAMS, type SideResult } from '../src/score.ts';

type Moment = { seq: number; text: string; weight: number };
type Hand = { no: number; seq: number; bids: Record<SeatId, number>; taken: Record<SeatId, number>; result: Record<string, SideResult> };

function handsOf(frame: Frame): Hand[] {
  const hands: Hand[] = [];
  let [bids, taken]: [Hand['bids'], Hand['taken']] = [{}, {}];
  for (const e of frame.log)
    for (const ev of e.events) {
      const seat = String(ev.seat);
      if (ev.type === 'spades.bid') bids[seat] = Number(ev.tricks);
      if (ev.type === 'spades.trick-won') taken[seat] = (taken[seat] ?? 0) + 1;
      if (ev.type !== 'spades.hand-scored') continue;
      hands.push({ no: Number(ev.hand), seq: e.seq, bids, taken, result: ev.result as Hand['result'] });
      [bids, taken] = [{}, {}];
    }
  return hands;
}

export function story(frame: Frame): GameStory {
  const { winners, teamScores = {} } = frame.outcome!;
  const hands = handsOf(frame);
  const pairs = TEAMS.map((team, k) => ({ team, seats: frame.seats.filter((_, i) => i % 2 === k) }));

  const swings: Moment[] = [];
  const best: GameStory['best'] = {};
  const top: Record<SeatId, Moment[]> = Object.fromEntries(frame.seats.map((s) => [s, []]));
  for (const h of hands)
    for (const { team, seats } of pairs) {
      const r = h.result[team];
      const both = `{${seats[0]}} and {${seats[1]}}`;
      const [own, at] = [(s: SeatId) => h.taken[s] ?? 0, { seq: h.seq }];
      for (const s of seats) {
        if (h.bids[s] === 0) {
          const held = own(s) === 0;
          swings.push({ ...at, text: `{${s}} ${held ? 'held' : 'lost'} a nil in hand ${h.no}`, weight: 100 });
          if (held) top[s].push({ ...at, text: `Held a nil in hand ${h.no}`, weight: 100 });
        } else top[s].push({ ...at, text: `Took ${own(s)} trick${own(s) === 1 ? '' : 's'} for a bid of ${h.bids[s]} in hand ${h.no}`, weight: own(s) >= h.bids[s] ? h.bids[s] * 10 - (own(s) - h.bids[s]) : 0.1 });
      }
      if (r.penalty) swings.push({ ...at, text: `${both} paid for ten bags in hand ${h.no}`, weight: r.penalty });
      if (r.contract < 0) swings.push({ ...at, text: `${both} fell short of ${r.bid} in hand ${h.no}`, weight: r.bid * 20 });
      else if (r.bid) swings.push({ ...at, text: `${both} made ${r.bid} in hand ${h.no}`, weight: r.bid * 10 });
    }
  for (const s of frame.seats) {
    const [first] = weightiest(top[s], 1);
    if (first) best[s] = { seq: first.seq, text: first.text };
  }

  const won = pairs.find((p) => p.seats.includes(winners[0]))!.team;
  const [high, low] = [teamScores[won], teamScores[TEAMS.find((t) => t !== won)!]];
  const say = (n: number) => String(n).replace('-', '−');
  return { how: `By ${high - low}, ${say(high)} to ${say(low)}`, turns: weightiest(swings).map(({ seq, text }) => ({ seq, text })), best };
}
