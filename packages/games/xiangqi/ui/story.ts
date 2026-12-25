// How a game of Chinese Chess was won, and the moves that won men. Who stood better takes a strong player to judge, so the story keeps to what the
// board shows for certain: men taken and not taken straight back, and the last move.
import { weightiest, type Frame, type GameStory, type SeatId } from '@boardgamecommons/core';
import type { Kind, View } from '../src/index.ts';
import { endingWords } from './events.ts';

const WORTH: Record<Kind, number> = { soldier: 1, advisor: 2, elephant: 2, horse: 4, cannon: 4.5, chariot: 9, general: 0 };
const worth = (kind: unknown) => WORTH[kind as Kind] ?? 0;
const a = (kind: unknown) => `${/^[ae]/.test(String(kind)) ? 'an' : 'a'} ${kind}`;
const capital = (text: string) => text[0].toUpperCase() + text.slice(1);

export async function story(frame: Frame): Promise<GameStory> {
  const v = frame.view as unknown as View;
  const { how, winner } = v.end!;
  const played = frame.log.flatMap((e) => e.events.filter((ev) => ev.type === 'moved').map((ev) => ({ ...ev, seq: e.seq, seat: String(ev.seat) as SeatId })) as { seq: number; seat: SeatId; [field: string]: unknown }[]);
  const moves = played.map((m, i) => {
    const [before, next] = [played[i - 1], played[i + 1]];
    // A trade wins only the difference: less what was just lost on that square, and less the man taken there next.
    let weight = worth(m.taken);
    if (m.taken && before?.taken && before.to === m.to) weight -= worth(before.taken);
    if (next?.taken && next.to === m.to) weight -= worth(m.man);
    const last = i === played.length - 1;
    const end = last && how === 'checkmate' ? `gave mate with ${m.written}` : last && how === 'stalemate' ? `left no move with ${m.written}` : '';
    return { seq: m.seq, seat: m.seat, weight: end ? 100 : m.taken ? weight : 0, text: end || `took ${a(m.taken)} with ${m.written}` };
  });
  const best: GameStory['best'] = {};
  for (const seat of v.seats) {
    const [top] = weightiest(moves.filter((m) => m.seat === seat), 1);
    if (top) best[seat] = { seq: top.seq, text: capital(top.text) };
  }
  const turns = Math.ceil(v.ply / 2);
  const length = `${turns} ${turns === 1 ? 'move' : 'moves'}`;
  return {
    how: winner ? `${capital(endingWords(how))}, in ${length}` : `${capital(endingWords(how))}, after ${length}`,
    turns: weightiest(moves).map((m) => ({ seq: m.seq, text: `{${m.seat}} ${m.text}` })),
    best,
  };
}
