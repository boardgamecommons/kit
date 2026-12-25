// A game under way, from a position as Chinese Chess programs write one (FEN).
import { createRng, type Game } from '@boardgamecommons/core';
import { boardOf, fromFen, LETTERS, name, point } from '../src/board.ts';
import rules, { type State } from '../src/index.ts';

export const game = rules as unknown as Game<any, any, any>;
export const seats = ['s0', 's1'];

/** Each piece is named by where it stands. `quiet` is how many moves have been played with nothing taken. */
export function at(fen: string, quiet = 0): State {
  const b = fromFen(fen);
  const cells = Array.from({ length: 90 }, (_, i) => {
    const on = point(i % 9, Math.floor(i / 9));
    const man = b.at[on];
    return man ? (man >> 3 ? LETTERS[man & 7].toLowerCase() : LETTERS[man]) + name(on) : null;
  });
  const s = { ...(game.setup({ seats, rng: createRng('at') }) as State), board: { w: 9, h: 10, cells }, quiet, ply: 100 + b.side, toMove: seats[b.side] };
  return { ...s, positions: [boardOf(s).key], did: [''] };
}
/** Moves are written b1c3, or by name, such as resign. */
export const read = (m: string) => {
  const way = /^([a-i]\d+)([a-i]\d+)$/.exec(m);
  return way ? { kind: 'move', from: way[1], to: way[2] } : { kind: m };
};
/** A short game: two cannons on the middle file give mate. */
export const SHORT = 'b1c3 b8c8 h3e3 i10i8 e3e7 c8c9 b3b8 c9f9 b8e8';
