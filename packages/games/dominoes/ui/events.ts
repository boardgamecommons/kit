// The Move Log's words for Dominoes, and what is said aloud.
import type { GameEvent, SeatId } from '@boardgamecommons/core';
import { dominoName, type DominoEnds } from '@boardgamecommons/presentation';
import type { HandResult } from '../src/index.ts';

const nameOf = (tile: unknown) => dominoName(String(tile).split('-').map(Number) as unknown as DominoEnds);

export function describeEvent(event: GameEvent, names: Record<SeatId, string>): string | null {
  // A pair goes by its own name, and a player alone by theirs.
  const who = (side: unknown) => names[String(side)] ?? String(side);
  switch (event.type) {
    case 'dominoes.play':
      return `played the ${nameOf(event.tile)}${event.end === null ? '' : ` at the ${event.end} end`}`;
    case 'dominoes.scored':
      return `${who(event.seat)} +${event.points}, now ${event.score}`;
    case 'dominoes.draw':
      return 'drew a tile';
    case 'dominoes.pass':
      return 'passed';
    case 'dominoes.hand-over': {
      const [r, scores] = [event.result as HandResult, event.scores as Record<string, number>];
      const how = r.out === null ? 'blocked' : `${who(r.out)} went out`;
      return `Hand ${r.hand}: ${how}. ${r.side === null ? 'Two were level, so nobody scores' : `${who(r.side)} +${r.points}, now ${scores[r.side]}`}`;
    }
    case 'dominoes.ready':
      return 'is ready for the next hand';
    case 'dominoes.deal':
      return `Hand ${event.hand} dealt. ${who(event.leader)} ${who(event.leader) === 'You' ? 'begin' : 'begins'}`;
    case 'dominoes.game-over':
      return `Game over: ${who(event.side)} won`;
    default:
      return null;
  }
}

/** For players who hear the table. The status line and the shell already say who won, and who is ready matters to nobody listening. */
export function sayEvent(event: GameEvent, names: Record<SeatId, string>): string | null {
  if (event.type === 'dominoes.game-over' || event.type === 'dominoes.ready') return null;
  return describeEvent(event, names)?.replaceAll('+', 'plus ') ?? null;
}
