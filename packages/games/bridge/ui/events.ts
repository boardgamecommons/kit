// The Move Log's words for bridge, and what is said aloud.
import type { GameEvent, SeatId } from '@boardgamecommons/core';
import { cardName, cardShort } from '@boardgamecommons/presentation';
import type { HandResult } from '../src/index.ts';
import { levelOf, type Doubled } from '../src/score.ts';
import { callName, contractName, ending, plural } from './words.ts';

const CALLED: Record<string, string> = { pass: 'passed', double: 'doubled', redouble: 'redoubled' };

function words(event: GameEvent, names: Record<SeatId, string>, card: (c: string) => string): string | null {
  const who = (seat: unknown) => names[String(seat)] ?? 'Open seat';
  switch (event.type) {
    case 'bridge.call':
      return `${CALLED[String(event.call)] ?? `bid ${callName(String(event.call))}`}: ${String(event.says).replace(/^./, (c) => c.toLowerCase())}`;
    case 'bridge.passed-out':
      return `Hand ${event.hand}: everyone passed`;
    case 'bridge.contract':
      return `${who(event.declarer)} to play ${contractName({ bid: String(event.bid), doubled: event.doubled as Doubled })}. Dummy: ${who(event.dummy)}`;
    case 'bridge.play':
      return `played ${card(String(event.card))}`;
    case 'bridge.trick-won':
      return `${who(event.seat)} won the trick`;
    case 'bridge.hand-scored': {
      const [r, scores] = [event.result as HandResult, event.scores as Record<string, number>];
      const total = Object.entries(scores).map(([side, n]) => `${side} ${r.points[side] ? `plus ${r.points[side]}, now ` : ''}${n}`).join('; ');
      const extra = [...r.honours.map((h) => `${who(h.seat)} held honours for ${h.points}`), ...(r.bonus ? [`${r.bonus.side} had ${r.bonus.points} for the rubber`] : [])];
      if (!r.contract) return `Hand ${r.hand} ${extra.length ? `was passed out. ${extra.join('. ')}` : 'scores nothing'}. ${total}`;
      return `Hand ${r.hand}: ${contractName(r.contract)} by ${who(r.declarer)}, ${ending(r.contract, r.taken)}: ${plural(r.taken, 'trick')} of the ${levelOf(r.contract.bid) + 6} needed. ${extra.map((x) => `${x}. `).join('')}${total}`;
    }
    case 'bridge.ready':
      return 'went on to the next hand';
    case 'bridge.deal': {
      const at = event.vulnerable as string[];
      return `Hand ${event.hand} dealt by ${who(event.dealer)}. Vulnerable: ${at.length ? at.join(' and ') : 'neither side'}`;
    }
    case 'bridge.game-over': {
      const won = event.won as string[];
      return won.length > 1 ? 'Game over: a draw' : `Game over: ${won[0]} won`;
    }
    default:
      return null;
  }
}

export const describeEvent = (event: GameEvent, names: Record<SeatId, string>): string | null => words(event, names, (c) => `${cardName(c)} (${cardShort(c)})`);

/** For players who hear the table. The status line and the shell say who won and that a player is ready. */
export function sayEvent(event: GameEvent, names: Record<SeatId, string>): string | null {
  return event.type === 'bridge.game-over' || event.type === 'bridge.ready' ? null : words(event, names, cardName);
}
