// What a score is called, for the table, the Move Log and screen readers.
import type { Step } from '../src/score.ts';

const PAIRS: Record<number, string> = { 2: 'Pair', 3: 'Three of a kind', 4: 'Four of a kind' };

export function stepName(s: Step): string {
  switch (s.kind) {
    case 'fifteen':
      return 'Fifteen';
    case 'thirty-one':
      return 'Thirty-one';
    case 'pair':
      return PAIRS[s.cards.length];
    case 'run':
      return `Run of ${s.cards.length}`;
    case 'flush':
      return 'Flush';
    case 'nobs':
      return 'His nobs';
    default:
      return 'Last card';
  }
}

export const plural = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'}`;
export const whose = (name: string): string => (name === 'You' ? 'your' : `${name}’s`);
