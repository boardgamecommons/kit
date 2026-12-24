// How a game of Go was won: the score, and the captures that shaped it. Who was ahead in the middle of a game takes a strong player to
// judge, so the story keeps to what the board shows for certain.
import { weightiest, type Frame, type GameStory, type SeatId } from '@boardgamecommons/core';
import type { View } from '../src/index.ts';
import { plural } from './events.ts';
import { points } from './model.ts';

export async function story(frame: Frame): Promise<GameStory> {
  const v = frame.view as unknown as View;
  const [black, white] = v.seats;
  const scores = v.scores!;
  const winner = scores[black] > scores[white] ? black : white;
  const loser = winner === black ? white : black;
  const captures = frame.log.flatMap((e) =>
    e.events.filter((ev) => ev.type === 'placed' && Number(ev.taken) > 0).map((ev) => ({ seq: e.seq, seat: String(ev.seat) as SeatId, weight: Number(ev.taken), text: `took ${plural(Number(ev.taken), 'stone')} with ${ev.at}` })),
  );
  const best: GameStory['best'] = {};
  for (const seat of v.seats) {
    const [top] = weightiest(captures.filter((m) => m.seat === seat), 1);
    if (top) best[seat] = { seq: top.seq, text: top.text[0].toUpperCase() + top.text.slice(1) };
  }
  return {
    how: `By ${points(scores[winner] - scores[loser])}, ${points(scores[winner])} to ${points(scores[loser])}${winner === white ? `, with ${points(v.komi)} komi` : ''}`,
    turns: weightiest(captures).map((m) => ({ seq: m.seq, text: `{${m.seat}} ${m.text}` })),
    best,
  };
}
