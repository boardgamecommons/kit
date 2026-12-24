// Plain-text Move Log formatter for Loaded Words events. No HTML, no DOM dependencies.
import type { GameEvent } from '@boardgamecommons/core';
import { weighed } from './model.ts';

const pts = (n: unknown) => `${n} point${n === 1 ? '' : 's'}`;

export function describeEvent(e: GameEvent): string | null {
  if (e.type === 'loaded-words.load') return `loaded ${e.word} for ${e.team === 'Brass' ? 'Slate' : 'Brass'}`;
  if (e.type === 'loaded-words.weigh') return `weighed ${weighed(String(e.load), String(e.answer), Number(e.tip))}`;
  if (e.type === 'loaded-words.vote') return `named ${e.word}`;
  if (e.type === 'loaded-words.named') return e.right ? `${e.team} found ${e.word} for ${pts(e.points)}` : `${e.team} named ${e.named}, which is wrong${e.word ? `. It was ${e.word}` : ''}`;
  if (e.type === 'loaded-words.over') return `Game over: ${e.team} won`;
  return null;
}
