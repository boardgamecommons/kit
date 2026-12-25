// How a game of Shogi was won, and the moves that won pieces. Who stood better takes a strong player to judge, so the story keeps to what the
// board shows for certain: pieces taken and not taken straight back, pieces promoted, and mate.
import { weightiest, type Frame, type GameStory, type SeatId } from '@boardgamecommons/core';
import type { View } from '../src/index.ts';
import { endingWords } from './events.ts';

const WORTH: Record<string, number> = { pawn: 1, lance: 3, knight: 4, silver: 5, gold: 6, bishop: 8, rook: 10, horse: 12, dragon: 13, 'promoted pawn': 5, 'promoted lance': 5, 'promoted knight': 5, 'promoted silver': 6 };
const worth = (kind: unknown) => WORTH[String(kind)] ?? 0;
const capital = (text: string) => text[0].toUpperCase() + text.slice(1);

export async function story(frame: Frame): Promise<GameStory> {
  const v = frame.view as unknown as View;
  const { how, winner } = v.end!;
  const played = frame.log.flatMap((e) => e.events.filter((ev) => ev.type === 'moved' || ev.type === 'dropped').map((ev) => ({ ...ev, seq: e.seq, seat: String(ev.seat) as SeatId })) as { seq: number; seat: SeatId; [field: string]: unknown }[]);
  const moves = played.map((m, i) => {
    const [before, next] = [played[i - 1], played[i + 1]];
    // A trade wins only the difference: less what was just lost on that square, and less the piece taken there next.
    let weight = worth(m.taken);
    if (m.taken && before?.taken && before.to === m.to) weight -= worth(before.taken);
    if (next?.taken && next.to === m.to) weight -= worth(m.promoted ?? m.man);
    if (m.promoted) weight += worth(m.promoted) - worth(m.man);
    const did = [m.taken ? `took a ${m.taken}` : '', m.promoted ? `made a ${m.promoted}` : ''].filter(Boolean).join(' and ');
    const mate = how === 'checkmate' && i === played.length - 1;
    return { seq: m.seq, seat: m.seat, weight: mate ? 100 : did ? weight : 0, text: mate ? `gave mate with ${m.text}` : `${did} with ${m.text}` };
  });
  const best: GameStory['best'] = {};
  for (const seat of v.seats) {
    const [top] = weightiest(moves.filter((m) => m.seat === seat), 1);
    if (top) best[seat] = { seq: top.seq, text: capital(top.text) };
  }
  const length = `${v.ply} ${v.ply === 1 ? 'move' : 'moves'}`;
  const words = capital(endingWords(how));
  return {
    // Shogi counts each player's turn as a move.
    how: how === 'long' ? 'Drawn after 500 moves' : `${words}, ${winner ? 'in' : 'after'} ${length}`,
    turns: weightiest(moves).map((m) => ({ seq: m.seq, text: `{${m.seat}} ${m.text}` })),
    best,
  };
}
