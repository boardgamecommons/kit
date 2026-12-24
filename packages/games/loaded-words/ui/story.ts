// How a game of Loaded Words was won, from the weighings and the words everyone saw named.
import { weightiest, type Frame, type GameStory, type SeatId } from '@boardgamecommons/core';
import type { View } from '../src/index.ts';

type Moment = { seq: number; text: string; weight: number };
const TIMES = ['', 'one weighing', 'two weighings', 'three weighings'];

export function story(frame: Frame): GameStory {
  const { teams } = frame.view as unknown as View;
  const { winners, teamScores = {} } = frame.outcome!;
  const swings: Moment[] = [];
  const top: Record<SeatId, Moment[]> = Object.fromEntries(frame.seats.map((s) => [s, []]));
  const weigher: Record<string, SeatId> = {};
  const loads: Record<string, SeatId[]> = { Brass: [], Slate: [] };
  let votes: { seat: SeatId; word: string }[] = [];
  for (const e of frame.log)
    for (const ev of e.events) {
      const [seat, team] = [String(ev.seat), String(ev.team)];
      if (ev.type === 'loaded-words.load') loads[team === 'Brass' ? 'Slate' : 'Brass'].push(seat);
      if (ev.type === 'loaded-words.weigh') weigher[team] = seat;
      if (ev.type === 'loaded-words.vote') votes.push({ seat, word: String(ev.word) });
      if (ev.type !== 'loaded-words.named') continue;
      const [tries, points] = [Number(ev.tries), Number(ev.points)];
      if (ev.right) {
        swings.push({ seq: e.seq, text: `{${weigher[team]}}’s team found ${ev.word} after ${TIMES[tries]}`, weight: points });
        top[weigher[team]].push({ seq: e.seq, text: `Weighed ${ev.word} in ${TIMES[tries]}`, weight: points + 0.5 });
        for (const v of votes) if (teams[v.seat] === team && v.word === ev.word) top[v.seat].push({ seq: e.seq, text: `Named ${ev.word} after ${TIMES[tries]}`, weight: points });
      } else if (ev.word) for (const s of new Set(loads[team])) top[s].push({ seq: e.seq, text: `Helped to hide ${ev.word}`, weight: 0.8 });
      if (ev.word) loads[team] = [];
      if (team === 'Slate') votes = [];
    }
  const best: GameStory['best'] = {};
  for (const s of frame.seats) {
    const [first] = weightiest(top[s], 1);
    if (first) best[s] = { seq: first.seq, text: first.text };
  }
  const won = teamScores[teams[winners[0]]];
  const lost = Object.entries(teamScores).find(([t]) => t !== teams[winners[0]])![1];
  return { how: `By ${won - lost}, ${won} to ${lost}`, turns: weightiest(swings).map(({ seq, text }) => ({ seq, text })), best };
}
