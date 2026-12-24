// How a game of Backgammon was won: the race both players had left after each turn, the hits that set it back, and how each game of a match
// ended, all from the public log.
import { weightiest, type Frame, type GameStory, type SeatId } from '@boardgamecommons/core';
import { BAR, notation } from '../src/board.ts';
import type { State } from '../src/index.ts';

type Played = { from: number; to: number; hit?: boolean }[];
const points = (n: number) => `${n} point${n === 1 ? '' : 's'}`;

export function story(frame: Frame): GameStory {
  const s = frame.view as unknown as State;
  const moments: { seq: number; seat: SeatId; weight: number; text: string }[] = [];
  for (const e of frame.log)
    for (const ev of e.events) {
      const seat = String(ev.seat);
      if (ev.type === 'moved') {
        const steps = ev.steps as unknown as Played;
        // A checker sent back has the whole way round to go again: what it lost is the ground it had made.
        const lost = steps.reduce((sum, x) => sum + (x.hit ? x.to : 0), 0);
        const hits = steps.filter((x) => x.hit).length;
        if (hits) moments.push({ seq: e.seq, seat, weight: lost, text: `hit ${hits > 1 ? `${hits} checkers` : 'a checker'} with ${notation(steps)}` });
        const [a, b] = ev.dice as number[];
        const gone = steps.reduce((sum, x) => sum + (x.from === BAR ? 25 : x.from) - x.to, 0);
        if (a === b && !hits && !ev.half) moments.push({ seq: e.seq, seat, weight: gone / 3, text: `rolled double ${a}s and moved ${gone}` });
      }
      if (ev.type === 'took') moments.push({ seq: e.seq, seat, weight: 12 + Number(ev.value), text: `took a double to ${ev.value}` });
      if (ev.type === 'won' && s.length > 1) moments.push({ seq: e.seq, seat, weight: 30 * Number(ev.points), text: `won ${points(Number(ev.points))}${ev.how === 'gammon' || ev.how === 'backgammon' ? ` with a ${ev.how}` : ev.how === 'dropped' ? ' when the double was dropped' : ''}` });
    }
  const best: GameStory['best'] = {};
  for (const seat of frame.seats) {
    const [top] = weightiest(moments.filter((m) => m.seat === seat), 1);
    if (top) best[seat] = { seq: top.seq, text: top.text[0].toUpperCase() + top.text.slice(1) };
  }
  const { side, points: last, how } = s.last!;
  const left = 15 - s.men[side ? 0 : 1][0].length;
  const ending = how === 'dropped' ? 'when the double was dropped' : how === 'single' ? `with ${left} checker${left === 1 ? '' : 's'} left to beat` : `with a ${how}`;
  return {
    how: s.length > 1 ? `${s.score[side]} to ${s.score[side ? 0 : 1]} in ${s.game} game${s.game === 1 ? '' : 's'}` : last > 1 ? `${points(last)[0].toUpperCase()}${points(last).slice(1)}, ${ending}` : ending[0].toUpperCase() + ending.slice(1),
    turns: weightiest(moments).map((m) => ({ seq: m.seq, text: `{${m.seat}} ${m.text}` })),
    best,
  };
}
