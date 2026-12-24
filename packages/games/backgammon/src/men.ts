// The checkers themselves, each with its own number, so that a table can move the one that moved. The page imports this without the rules.
import type { Dice } from '@boardgamecommons/tabletop';
import { BAR, numbers, OFF, read, type Position, type Step } from './board.ts';

export type Side = 0 | 1;
/** 26 places by their owner's own count (0 is off, 25 is the bar), each with the checkers there, the top one last. */
export type Places = number[][];

/** The board as `side` sees it. */
export const position = (men: readonly Places[], side: Side): Position => read(men[side].map((at) => at.length), men[1 - side].map((at) => at.length));

/** Moves the checkers themselves. A hit sends theirs to the bar. */
export function walk(men: readonly Places[], side: Side, steps: readonly Step[]): Places[] {
  const next = men.map((places) => places.map((at) => [...at]));
  for (const [from, to] of steps) {
    next[side][to].push(next[side][from].pop()!);
    const there = to === OFF ? [] : next[1 - side][25 - to];
    if (there.length) next[1 - side][BAR].push(there.pop()!);
  }
  return next;
}

/** The numbers a side has to play in one move: all of them, or two of a double that is played in halves. */
export const rolled = (s: { dice: Dice[]; half?: 1 | 2 }, side: Side): number[] => numbers(s.dice[side].map((d) => d.value)).slice(0, s.half ? 2 : 4);
