// A bot for two players who see everything: chess, draughts and their relatives. It looks as far ahead as a budget of positions allows,
// never a clock, so a replay of the same match with the same seed plays the same move on any machine.
import type { Rng } from '@boardgamecommons/core';

/** What the search needs to know about a game. `P` is a position, as small and quick to copy as you can make it. */
export interface Duel<P, M> {
  /** Every legal move of whoever is to move. None means the game is over. */
  moves(position: P): M[];
  /** The position once `move` is played, with the other player to move. */
  after(position: P, move: M): P;
  /** How good it is for whoever is to move. `over` is true when they have no move: return a large number, above any other score, for a win or
   * its negative for a loss, and 0 for a draw. */
  score(position: P, over: boolean): number;
  /** A draw whatever is left on the board, such as a position repeated too often. */
  drawn?(position: P): boolean;
  /** Which moves to look at first, highest first: what takes the most with the least. The better the guess, the further it sees. */
  promise?(position: P, move: M): number;
  /** The moves too sharp to stop at, such as captures. When the depth runs out it plays these through before it scores. */
  loud?(position: P, move: M): boolean;
}

export interface SearchOptions {
  /** Positions it may look at, in all. This is the bot's strength, and its time: measure your slowest position on the hosted engine. */
  budget: number;
  /** Moves ahead at most, not counting loud ones. Default: as far as the budget goes. */
  depth?: number;
  /** The chance that it plays any legal move instead, for an easy bot. */
  slip?: number;
  rng: Rng;
}

/** The best move it finds, or undefined where there is none. Equal moves are picked between by `rng`. */
export function search<P, M>(duel: Duel<P, M>, position: P, { budget, depth = 64, slip = 0, rng }: SearchOptions): M | undefined {
  const all = duel.moves(position);
  if (all.length < 2) return all[0];
  if (slip > 0 && rng.next() < slip) return all[rng.int(all.length)];
  let left = budget;
  let spent = false;
  /** The last depth stopped short of the end somewhere, so looking further may show more. */
  let short = true;
  const ordered = (at: P, moves: M[]): M[] => {
    if (!duel.promise) return moves;
    return moves.map((m) => ({ m, p: duel.promise!(at, m) })).sort((a, b) => b.p - a.p).map(({ m }) => m);
  };
  /** The sooner a win and the later a loss, the better. */
  const ending = (score: number, ply: number) => score - Math.sign(score) * ply;

  const look = (at: P, deep: number, ply: number, low: number, high: number): number => {
    if (left-- <= 0) return (spent = true), 0;
    if (duel.drawn?.(at)) return 0;
    let moves = duel.moves(at);
    if (!moves.length) return ending(duel.score(at, true), ply);
    if (deep <= 0) {
      short = true;
      // Nobody has to go on taking, so standing still is one of the choices.
      const now = duel.score(at, false);
      if (!duel.loud || now >= high) return now;
      if (now > low) low = now;
      moves = moves.filter((m) => duel.loud!(at, m));
    }
    for (const m of ordered(at, moves)) {
      const value = -look(duel.after(at, m), deep - 1, ply + 1, -high, -low);
      if (spent) return 0;
      if (value > low) low = value;
      if (low >= high) break;
    }
    return low;
  };

  // Shuffled first, so that moves it cannot tell apart are not always played in the same order.
  let line = ordered(position, rng.shuffle(all));
  for (let deep = 1; deep <= depth && short && !spent; deep++) {
    short = false;
    const seen: { m: M; value: number }[] = [];
    let low = -Infinity;
    for (const m of line) {
      const value = -look(duel.after(position, m), deep - 1, 1, -Infinity, -low);
      if (spent) break;
      seen.push({ m, value });
      if (value > low) low = value;
    }
    // A depth cut short still counts where it got past the move it thought best: it only stops at one it proved better.
    const best = seen.reduce<{ m: M; value: number } | undefined>((a, b) => (a && a.value >= b.value ? a : b), undefined);
    if (best) line = [best.m, ...line.filter((m) => m !== best.m)];
  }
  return line[0];
}
