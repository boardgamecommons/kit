// The Move Log's words for Oh Hell, and what is said aloud.
import type { GameEvent, SeatId } from '@boardgamecommons/core';
import { cardName, cardShort } from '@boardgamecommons/presentation';

type BySeat = Record<SeatId, number>;

const signed = (n: number) => (n ? `${n < 0 ? '−' : '+'}${Math.abs(n)}` : '0');
const list = (l: string[]) => (l.length < 2 ? l.join('') : `${l.slice(0, -1).join(', ')} and ${l.at(-1)}`);

function words(event: GameEvent, names: Record<SeatId, string>, card: (c: string) => string): string | null {
  const who = (seat: unknown) => names[String(seat)] ?? 'Open seat';
  switch (event.type) {
    case 'oh-hell.bid':
      return `bid ${event.tricks}`;
    case 'oh-hell.play':
      return `played ${card(String(event.card))}`;
    case 'oh-hell.trick-won':
      return `${who(event.seat)} won the trick`;
    case 'oh-hell.hand-scored': {
      const [bids, taken, points] = [event.bids as BySeat, event.taken as BySeat, event.points as BySeat];
      const got = (right: boolean) => Object.keys(points).filter((s) => (bids[s] === taken[s]) === right).map((s) => `${who(s)} ${signed(points[s])}`).join(', ');
      const [right, missed] = [got(true), got(false)];
      const parts = [right ? `exactly right: ${right}` : 'nobody was right', ...(missed ? [right ? `missed: ${missed}` : missed] : [])];
      return `Hand ${event.hand}, ${parts.join('; ')}`;
    }
    case 'oh-hell.deal':
      return `Hand ${event.hand}: ${event.size} card${event.size === 1 ? '' : 's'} each, ${card(String(event.turned))} turned up for trumps`;
    case 'oh-hell.game-over': {
      const winners = (event.winners as SeatId[]).map(who);
      return `Game over: ${list(winners)} ${winners.length > 1 ? 'shared the win' : 'won'}`;
    }
    default:
      return null;
  }
}

export const describeEvent = (event: GameEvent, names: Record<SeatId, string>): string | null => words(event, names, (c) => `${cardName(c)} (${cardShort(c)})`);

/** For players who hear the table. The shell says who won. */
export const sayEvent = (event: GameEvent, names: Record<SeatId, string>): string | null =>
  event.type === 'oh-hell.game-over' ? null : (words(event, names, cardName)?.replaceAll('−', 'minus ').replaceAll('+', 'plus ') ?? null);
