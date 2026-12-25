// How a game of Draughts was won: the chains that took the most, and the kings. Who stood better in the middle of a game takes a strong
// player to judge, so the story keeps to what the board shows for certain.
import { weightiest, type Frame, type GameStory, type SeatId } from '@boardgamecommons/core';
import type { View } from '../src/index.ts';
import { DRAWN } from './events.ts';

const men = (n: number) => `${n} ${n === 1 ? 'man' : 'men'}`;

export async function story(frame: Frame): Promise<GameStory> {
  const v = frame.view as unknown as View;
  const moves = frame.log.flatMap((e) =>
    e.events.filter((ev) => ev.type === 'moved').map((ev) => {
      const [path, taken] = [ev.path as number[], (ev.taken as number[]).length];
      const to = path[path.length - 1];
      const text = taken ? `took ${men(taken)}${ev.crowned ? ` and crowned a king on ${to}` : `, landing on ${to}`}` : `crowned a king on ${to}`;
      return { seq: e.seq, seat: String(ev.seat) as SeatId, weight: taken + (ev.crowned ? 1.5 : 0), text };
    }),
  );
  const best: GameStory['best'] = {};
  for (const seat of frame.seats) {
    const [top] = weightiest(moves.filter((m) => m.seat === seat), 1);
    if (top) best[seat] = { seq: top.seq, text: top.text[0].toUpperCase() + top.text.slice(1) };
  }
  const left = (seat: SeatId) => v.board.filter((m) => m?.[0].toLowerCase() === (seat === v.sides[0] ? 'b' : 'w')).length;
  const loser = v.sides.find((s) => s !== v.winner)!;
  return {
    how: v.winner === null ? DRAWN[v.drawn!] : left(loser) ? `By leaving ${men(left(loser))} no move` : `By taking every man, with ${left(v.winner)} left`,
    turns: weightiest(moves.filter((m) => m.weight > 1)).map((m) => ({ seq: m.seq, text: `{${m.seat}} ${m.text}` })),
    best,
  };
}
