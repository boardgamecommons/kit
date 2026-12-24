// Plain-text Move Log formatter for Backgammon events. No HTML, no DOM dependencies.
import type { GameEvent, SeatId } from '@boardgamecommons/core';
import { BAR, notation, OFF } from '../src/board.ts';

type Played = { from: number; to: number; hit?: boolean }[];
const roll = (dice: unknown) => (Array.isArray(dice) ? dice.join(' and ') : '');
const points = (n: unknown) => `${n} point${n === 1 ? '' : 's'}`;

const line = (event: GameEvent, names: Record<SeatId, string>, turn: (steps: Played) => string): string | null => {
  const who = names[String(event.seat)] ?? 'The other player';
  switch (event.type) {
    case 'moved': return `${event.half === 2 ? 'went on' : `rolled ${roll(event.dice)}`}: ${turn(event.steps as unknown as Played)}`;
    case 'stuck': return `${who} rolled ${roll(event.dice)} and couldn’t move`;
    case 'rolled': return `rolled ${roll(event.dice)}`;
    case 'doubled': return `offered to double to ${event.to}`;
    case 'took': return `took the double, so the cube is at ${event.value}`;
    case 'dropped': return 'dropped the double';
    case 'won': return `${who} won ${points(event.points)}${event.how === 'gammon' || event.how === 'backgammon' ? ` with a ${event.how}` : ''}`;
    case 'ready': return 'was ready for the next game';
    case 'opened': return `${who} starts game ${event.game} with ${roll(event.dice)}`;
    default: return null;
  }
};

export const describeEvent = (event: GameEvent, names: Record<SeatId, string>): string | null => line(event, names, notation);

/** The same for ears: `13 to 8, hitting, and the bar to 20`. */
const aloud = (steps: Played): string => {
  const name = (n: number) => (n === BAR ? 'the bar' : n === OFF ? 'off' : String(n));
  return steps.map(({ from, to, hit }) => `${name(from)} to ${name(to)}${hit ? ', hitting' : ''}`).join(', ').replace(/ to off/g, ' off');
};
export const sayEvent = (event: GameEvent, names: Record<SeatId, string>): string | null => line(event, names, aloud);
