// How a game of Crokinole was won. A flick's worth is how far it moved the round's score: what its side gained, less what the best rival did.
import { weightiest, type Frame, type GameEvent, type GameStory, type SeatId } from '@boardgamecommons/core';
import { sideOf, type State } from '../src/index.ts';

const many = (n: number, one: string, more = `${one}s`) => `${n === 1 ? 'a' : n} ${n === 1 ? one : more}`;

function told(e: GameEvent, round: number): string {
  const [twenties, cleared] = [Number(e.twenties), Number(e.cleared)];
  const did = [];
  if (twenties) did.push(`made ${many(twenties, 'twenty', 'twenties')}`);
  if (cleared) did.push(`knocked ${many(cleared, 'rival disc')} off`);
  return `${did.join(' and ') || 'found a good place'} in round ${round}`;
}

export async function story(frame: Frame): Promise<GameStory> {
  const v = frame.view as unknown as State;
  let round = 1;
  const flicks = frame.log.flatMap((entry) => {
    const now = round;
    if (entry.events.some((e) => e.type === 'round')) round++;
    return entry.events.filter((e) => e.type === 'flicked' && !e.fouled).map((e) => {
      const seat = String(e.seat) as SeatId;
      const gained = e.gained as number[];
      const side = sideOf(v, seat);
      const weight = gained[side] - Math.max(...gained.filter((_, i) => i !== side));
      return { seq: entry.seq, seat, weight, text: told(e, now) };
    });
  });
  const best: GameStory['best'] = {};
  for (const seat of v.seats) {
    const [top] = weightiest(flicks.filter((f) => f.seat === seat), 1);
    if (top) best[seat] = { seq: top.seq, text: top.text[0].toUpperCase() + top.text.slice(1) };
  }
  const [hi, lo] = [...v.match].sort((a, b) => b - a);

  return {
    how: hi === lo ? `${hi} points each in the match` : `By ${hi - lo}, ${hi} to ${lo}${v.done.length > 1 ? ` over ${v.done.length} rounds` : ''}`,
    turns: weightiest(flicks).map((f) => ({ seq: f.seq, text: `{${f.seat}} ${f.text}` })),
    best,
  };
}
