// How a game of Chess was won, and the moves that won men. Who stood better takes a strong player to judge, so the story keeps to what the
// board shows for certain: men taken and not taken straight back, pawns promoted, and mate.
import { weightiest, type Frame, type GameStory, type SeatId } from '@boardgamecommons/core';
import type { Kind, View } from '../src/index.ts';
import { endingWords } from './events.ts';

const WORTH: Record<Kind, number> = { pawn: 1, knight: 3, bishop: 3, rook: 5, queen: 9, king: 0 };
const worth = (kind: unknown) => WORTH[kind as Kind] ?? 0;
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
    if (next?.taken && next.to === m.to) weight -= worth(m.becomes ?? m.man);
    if (m.becomes) weight += worth(m.becomes) - 1;
    const did = [m.taken ? `took a ${m.taken}` : '', m.becomes ? `made a ${m.becomes}` : ''].filter(Boolean).join(' and ');
    const mate = how === 'checkmate' && i === played.length - 1;
    return { seq: m.seq, seat: m.seat, weight: mate ? 100 : did ? weight : 0, castled: m.castled, text: mate ? `gave mate with ${m.san}` : `${did} with ${m.san}` };
  });
  const best: GameStory['best'] = {};
  for (const seat of v.seats) {
    const own = moves.filter((m) => m.seat === seat);
    const [top] = weightiest(own, 1);
    const castled = own.find((m) => m.castled);
    if (top) best[seat] = { seq: top.seq, text: capital(top.text) };
    else if (castled) best[seat] = { seq: castled.seq, text: `Castled on the ${castled.castled}’s side` };
  }
  const turns = Math.ceil(v.ply / 2);
  const length = `${turns} ${turns === 1 ? 'move' : 'moves'}`;
  return {
    how: winner ? `${capital(endingWords(how))}, in ${length}` : `${capital(endingWords(how))}, after ${length}`,
    turns: weightiest(moves).map((m) => ({ seq: m.seq, text: `{${m.seat}} ${m.text}` })),
    best,
  };
}
