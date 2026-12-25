// Plain-text Move Log formatter for Millrace events. No HTML, no DOM dependencies.
import type { GameEvent } from '@boardgamecommons/core';
import { MILLS } from '../src/valley.ts';
import { rainSaid } from './model.ts';

const list = (words: string[]) => (words.length < 2 ? (words[0] ?? '') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`);

export function describeEvent(e: GameEvent): string | null {
  if (e.type === 'millrace.lay') return `laid ${rainSaid({ on: Number(e.on), rain: Number(e.rain) })}`;
  if (e.type === 'millrace.show') return `lit a lantern: opens ${MILLS[Number(e.gate)]} by ${e.open}`;
  if (e.type === 'millrace.round') {
    const filled = (e.filled as number[]).map((i) => MILLS[i]);
    const spilt = (e.spills as number[]).reduce((a, b) => a + b, 0);
    return `Round ${e.round}: ${filled.length ? `${list(filled)} filled ${filled.length === 1 ? 'an order' : 'orders'}` : 'no orders filled'}${spilt ? `, and ${spilt} of water went over` : ''}. Sandbags: ${e.bags}`;
  }
  if (e.type === 'millrace.over') return e.won ? 'Every order is filled' : e.end === 'flood' ? 'The valley flooded' : `Out of time, with ${e.left} order${e.left === 1 ? '' : 's'} left`;
  return null;
}
