// Positions drawn as text, for the tests: X is Black, O is White, a dot is empty.
import { createRng, type Game } from '@boardgamecommons/core';
import { keyOf, read } from '../src/board.ts';
import rules, { type State } from '../src/index.ts';

export const go = rules as unknown as Game<any, any, any>;
export const seats = ['s0', 's1'];
export const rng = createRng('go-test');

export const cells = (rows: string): Int8Array => Int8Array.from(rows.replace(/\s/g, ''), (c) => '.XO'.indexOf(c));

/** A game at this 9×9, 13×13 or 19×19 position, with `toMove` next. This is the first position it has had. */
export function at(rows: string, toMove: 'X' | 'O' = 'X', options: Record<string, string> = {}): State {
  const board = cells(rows);
  const n = Math.sqrt(board.length);
  const s = go.setup({ seats, rng, options: { size: { 9: 'small', 13: 'medium', 19: 'full' }[n]!, ...options } });
  return { ...s, board: { w: n, h: n, cells: Array.from(board, (c) => (c ? seats[c - 1] : null)) }, toMove: seats[toMove === 'X' ? 0 : 1], history: [keyOf(read(board, n))] };
}

export const draw = (s: State): string => {
  const { w, cells } = s.board;
  return cells.map((c, i) => (c === null ? '.' : c === 's0' ? 'X' : 'O') + (i % w === w - 1 ? '\n' : '')).join('').trim();
};

/** Plays moves in turn: 'c3' counts columns from a and rows from the top, both from 1; 'pass' passes. */
export function play(s: State, ...moves: string[]): State {
  for (const m of moves) {
    const res = go.applyMove(s, s.toMove, move(m), rng) as any;
    if (!res.ok) throw new Error(`${m}: ${res.error}`);
    s = res.state;
  }
  return s;
}
export const move = (m: string): any => (m === 'pass' ? { kind: 'pass' } : { kind: 'place', x: m.charCodeAt(0) - 97, y: Number(m.slice(1)) - 1 });
export const refusal = (s: State, m: any, seat = s.toMove): string => (go.applyMove(s, seat, typeof m === 'string' ? move(m) : m, rng) as any).error;

/** A finished 9×9 game: Black has the left four columns and White the rest, with one dead stone inside each other's side. */
export const FINISHED = `.X.XO.O..
                         XXXXOOO.X
                         .X.XO.O..
                         XXXXOOOOO
                         .X.XO.O.O
                         XXXXOOOOO
                         XXXXOOOOO
                         O..XO.O.O
                         ...XOOOOO`;
