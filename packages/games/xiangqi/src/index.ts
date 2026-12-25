// Chinese Chess, or Xiangqi (public domain), by the World Xiangqi Rules of 2018. Rules in ../RULES.md, with what this table settles for itself:
// how a position that keeps coming back is judged. s0 is Red, who moves first.
import type { BotDifficulty, Game, GameEvent, Json, MoveResult, SeatId } from '@boardgamecommons/core';
import { squareGrid, type SquareGrid } from '@boardgamecommons/tabletop';
import { ADVISOR, type Board, boardOf, CANNON, CHARIOT, column, ELEPHANT, from, fromFen, GENERAL, home, HORSE, KINDS, type Kind, LETTERS, manOf, name, nameAt, point, pointOf, row, SOLDIER, START, to, type Ply } from './board.ts';
import { choose } from './bot.ts';

export type { Kind } from './board.ts';
/** What the pieces are marked with. */
export type Signs = 'characters' | 'simple';
/** How a game ended. */
export type Ending = 'checkmate' | 'stalemate' | 'resigned' | 'perpetual-check' | 'perpetual-chase' | 'agreed' | 'repeated' | 'fifty' | 'dead';
export type End = { how: Ending; winner: SeatId | null };

export type State = {
  signs: Signs;
  /** Each point holds a man or null, a10 first: files a to i from Red's left, rows 1 to 10 from Red's side. A man is his letter, capitals for
   * Red, and the point he started on, such as `Ch3`, which is his for the whole game. */
  board: SquareGrid;
  /** Red, then Black. */
  seats: SeatId[];
  /** Null once the game is over. */
  toMove: SeatId | null;
  /** Moves by either player since a man was taken. */
  quiet: number;
  ply: number;
  /** The men taken, in order. */
  taken: string[];
  /** Whoever offered a draw that still stands. */
  offer: SeatId | null;
  /** The ply from which each player may offer a draw again. */
  offers: { [seat: string]: number };
  /** The number of every position since `quiet` was last 0. */
  positions: number[];
  /** What the move that led to each of them did: `+` for check, or the men it chased, with a space between. */
  did: string[];
  end: End | null;
};
export type Move = { kind: 'move'; from: string; to: string } | { kind: 'offer' } | { kind: 'accept' } | { kind: 'resign' };
/** What everyone sees. `check` is whether the player to move is in check, and `last` lists the moves that would end the game now because the
 * position has come up too often. */
export type View = Omit<State, 'positions' | 'did'> & { check: boolean; last: (End & { from: string; to: string })[] };

/** A player may offer a draw once in this many of their own moves. */
const OFFER_EVERY = 10;
/** Moves by either player with nothing taken that make a draw: fifty each. */
export const QUIET = 100;

/** A point's place in the state's list, from its number on `Board`. */
const cell = (at: number) => row(at) * 9 + column(at);

const asMove = (m: Ply): Move => ({ kind: 'move', from: name(from(m)), to: name(to(m)) });
const other = (s: State, seat: SeatId) => (seat === s.seats[0] ? s.seats[1] : s.seats[0]);

/** What a move did to the other player, who is now to move on `b`: gave check, or chased men, which is to threaten one it did not threaten
 * before. `before` is what its player already threatened. Men are called by their names in `cells`. */
function deed(b: Board, before: readonly Ply[], m: Ply, cells: readonly (string | null)[]): string {
  if (b.check()) return '+';
  b.pass();
  const now = b.threats();
  b.pass();
  // The man that moved made its old threats from where it stood.
  const fresh = now.filter((t) => !before.includes(from(t) === to(m) ? from(m) | (to(t) << 8) : t) || (from(t) === to(m) && !inLine(m, to(t))));
  return [...new Set(fresh.map((t) => cells[cell(to(t))]!))].sort().join(' ');
}
/** Whether a man moved straight towards or away from `at`, so that he already looked at it. */
const inLine = (m: Ply, at: number) => (row(from(m)) === row(to(m)) ? row(at) === row(to(m)) : column(from(m)) === column(to(m)) && column(at) === column(to(m)));

/** Judges a position that has come up for the third time, from all that was done since the first. One side that gave check with every move
 * loses. So does one that chased the same man with every move. Where both did as bad, or neither did either, it is a draw. */
export function judge(positions: readonly number[], did: readonly string[]): { how: 'perpetual-check' | 'perpetual-chase' | 'repeated'; loser: 'mover' | 'other' | null } | null {
  const last = positions.length - 1;
  let seen = 0;
  let first = last;
  for (let i = last; i >= 0; i -= 2) if (positions[i] === positions[last]) [seen, first] = [seen + 1, i];
  if (seen < 3) return null;
  const guilt = (start: number): 0 | 1 | 2 => {
    let chased: string[] | null = null;
    let checks = true;
    for (let i = start; i > first; i -= 2) {
      if (did[i] !== '+') checks = false;
      const men = did[i] === '+' ? [] : did[i].split(' ').filter(Boolean);
      chased = chased === null ? men : chased.filter((man) => men.includes(man));
    }
    return checks ? 2 : chased!.length ? 1 : 0;
  };
  const [mover, rival] = [guilt(last), guilt(last - 1)];
  if (mover === rival) return { how: 'repeated', loser: null };
  return { how: Math.max(mover, rival) === 2 ? 'perpetual-check' : 'perpetual-chase', loser: mover > rival ? 'mover' : 'other' };
}

/** The moves that would bring a position back for the third time, and how each would be judged. */
function closing(s: State, b: Board, legal: readonly Ply[]): { ply: Ply; end: End }[] {
  const seen = new Map<number, number>();
  for (const k of s.positions) seen.set(k, (seen.get(k) ?? 0) + 1);
  if (![...seen.values()].some((n) => n > 1)) return [];
  const seat = s.seats[b.side];
  let before: Ply[] | null = null;
  return legal.flatMap((m) => {
    if (b.at[to(m)]) return [];
    b.play(m);
    const { key } = b;
    b.back();
    if ((seen.get(key) ?? 0) < 2) return [];
    before ??= b.threats();
    const cells = [...s.board.cells] as (string | null)[];
    [cells[cell(to(m))], cells[cell(from(m))]] = [cells[cell(from(m))], null];
    b.play(m);
    const verdict = judge([...s.positions, key], [...s.did, deed(b, before, m, cells)])!;
    b.back();
    return [{ ply: m, end: { how: verdict.how, winner: verdict.loser === null ? null : verdict.loser === 'mover' ? other(s, seat) : seat } }];
  });
}

/** What a player may do beside moving a man. */
function beside(s: State, seat: SeatId): Move[] {
  const out: Move[] = [];
  if (s.offer !== null && s.offer !== seat) out.push({ kind: 'accept' });
  if (s.offer === null && s.ply >= s.offers[seat]) out.push({ kind: 'offer' });
  out.push({ kind: 'resign' });
  return out;
}

/** Why a man can't go there, in words that help. */
function why(b: Board, a: number, z: number): string {
  if (a < 0 || z < 0) return 'That point is not on the board.';
  const man = b.at[a];
  if (!man) return 'There is nothing on that point to move.';
  if (man >> 3 !== b.side) return 'That is the other player’s piece.';
  const moves = b.moves();
  if (a === z) return !moves.some((m) => from(m) === a) ? 'That piece has nowhere to go yet.' : b.check() ? 'You are in check, and moving that piece doesn’t help.' : 'Moving that piece would leave your general in check.';
  if (b.at[z] && b.at[z] >> 3 === b.side) return 'Your own piece stands there.';
  if (moves.some((m) => from(m) === a && to(m) === z)) {
    const mine = (man & 7) === GENERAL ? z : b.generals[b.side];
    const theirs = b.generals[b.side ^ 1];
    if (column(mine) === column(theirs)) {
      const [top, foot] = [Math.min(mine, theirs), Math.max(mine, theirs)];
      let between = 0;
      for (let at = top + 16; at < foot; at += 16) between += Number(at === z || (at !== a && b.at[at] !== 0));
      if (!between) return 'The two generals may not face each other with nothing between them.';
    }
    return b.check() ? 'Your general would still be in check.' : 'That would leave your general in check.';
  }
  const kind = man & 7;
  const [dx, dy] = [Math.abs(column(z) - column(a)), Math.abs(row(z) - row(a))];
  if (kind === GENERAL) return dx + dy === 1 ? 'The general may not leave the palace.' : 'The general moves one point along a line.';
  if (kind === ADVISOR) return dx === 1 && dy === 1 ? 'An advisor may not leave the palace.' : 'An advisor moves one point along the palace’s diagonals.';
  if (kind === ELEPHANT) return dx !== 2 || dy !== 2 ? 'An elephant moves exactly two points diagonally.' : home(z, b.side) ? 'Something stands in the middle of that elephant’s step.' : 'An elephant may not cross the river.';
  if (kind === HORSE) return dx * dy === 2 ? 'Something stands beside the horse and blocks that way.' : 'A horse moves one point along a line, then one diagonally outward.';
  if (kind === SOLDIER) return dx === 1 && dy === 0 ? 'A soldier moves sideways only once it is across the river.' : 'A soldier moves one point at a time, and never back.';
  if (dx && dy) return `A ${KINDS[kind]} moves in a straight line.`;
  if (kind === CANNON) return b.at[z] ? 'A cannon takes by jumping over exactly one piece.' : 'A cannon jumps only to take.';
  return kind === CHARIOT ? 'Something stands in the way.' : 'That piece can’t go there.';
}

const xiangqi: Game<State, Move, View> = {
  id: 'xiangqi',
  name: 'Chinese Chess',
  minSeats: 2,
  maxSeats: 2,
  options: [
    { id: 'signs', label: 'Pieces', kind: 'choice', choices: [{ value: 'characters', label: 'Chinese characters' }, { value: 'simple', label: 'Pictures and letters' }], default: 'characters' },
  ],

  setup({ seats, options }) {
    const start = fromFen(START);
    let board = squareGrid.create(9, 10);
    for (let y = 0; y < 10; y++)
      for (let x = 0; x < 9; x++) {
        const man = start.at[point(x, y)];
        if (man) board = squareGrid.set(board, x, y, `${man >> 3 ? LETTERS[man & 7].toLowerCase() : LETTERS[man]}${nameAt(x, y)}`);
      }
    const [red, black] = seats;
    return { signs: options?.signs === 'simple' ? 'simple' : 'characters', board, seats: [red, black], toMove: red, quiet: 0, ply: 0, taken: [], offer: null, offers: { [red]: 0, [black]: 0 }, positions: [start.key], did: [''], end: null };
  },

  activeSeats: (s) => (s.toMove === null ? [] : [s.toMove]),

  getLegalMoves: (s, seat) => (seat === s.toMove ? [...boardOf(s).legal().map(asMove), ...beside(s, seat)] : []),

  applyMove(s, seat, move): MoveResult<State> {
    const no = (error: string) => ({ ok: false as const, error });
    if (s.toMove === null) return no('The game is over, so no more moves can be made.');
    if (seat !== s.toMove) return no('It is not your turn yet.');
    const m = move as { kind?: unknown; from?: unknown; to?: unknown } | null;
    if (m === null || typeof m !== 'object' || Array.isArray(m)) return no('Move one of your pieces.');
    const rival = other(s, seat);
    const over = (how: Ending, winner: SeatId | null, events: GameEvent[]): MoveResult<State> => ({
      ok: true, state: { ...s, toMove: null, offer: null, end: { how, winner } }, events: [...events, { type: 'ended', how, winner }],
    });
    if (m.kind === 'resign') return over('resigned', rival, [{ type: 'resigned', seat }]);
    if (m.kind === 'accept') return s.offer === rival ? over('agreed', null, [{ type: 'accepted', seat }]) : no('Nobody has offered you a draw.');
    if (m.kind === 'offer') {
      if (s.offer === seat) return no('Your offer already stands. Now make your move.');
      if (s.offer !== null) return no('They have offered you a draw. Accept it, or play on.');
      if (s.ply < s.offers[seat]) return no('You offered a draw a short while ago. Play on a little first.');
      return { ok: true, state: { ...s, offer: seat, offers: { ...s.offers, [seat]: s.ply + 2 * OFFER_EVERY } }, events: [{ type: 'offered', seat }] };
    }
    if (m.kind !== 'move') return no('Move one of your pieces.');
    const b = boardOf(s);
    const [a, z] = [pointOf(m.from), pointOf(m.to)];
    const ply = b.moves().find((o) => from(o) === a && to(o) === z);
    const written = ply === undefined ? '' : b.written(ply);
    const before = ply === undefined || b.at[z] ? [] : b.threats();
    if (ply === undefined || !b.play(ply)) return no(why(b, a, z));

    // The same move on the men themselves, who keep their names.
    const cells = [...s.board.cells] as (string | null)[];
    const man = cells[cell(a)]!;
    const taken = cells[cell(z)];
    [cells[cell(z)], cells[cell(a)]] = [man, null];
    // Nothing from before a man was taken can come back, so what that move did never matters.
    const positions = taken ? [b.key] : [...s.positions, b.key];
    const did = taken ? [''] : [...s.did, deed(b, before, ply, cells)];
    const check = b.check();
    const state: State = {
      ...s, board: { ...s.board, cells }, toMove: rival, quiet: b.quiet, ply: s.ply + 1, taken: taken ? [...s.taken, taken] : s.taken, positions, did,
      // An offer stands until the other player has answered it, by accepting or by moving.
      offer: s.offer === seat ? seat : null,
    };
    const kindOf = (who: string): Kind => KINDS[manOf(who[0]) & 7];
    const events: GameEvent[] = [
      { type: 'moved', seat, man: kindOf(man), from: name(a), to: name(z), written, ...(taken ? { taken: kindOf(taken) } : {}), ...(check ? { check: true } : {}) },
      ...(s.offer === rival ? [{ type: 'declined', seat }] : []),
    ];
    const verdict = judge(positions, did);
    const end: End | null = !b.canMove()
      ? { how: check ? 'checkmate' : 'stalemate', winner: seat }
      : verdict ? { how: verdict.how, winner: verdict.loser === null ? null : verdict.loser === 'mover' ? rival : seat }
      : b.dead() ? { how: 'dead', winner: null }
      : b.quiet >= QUIET ? { how: 'fifty', winner: null }
      : null;
    if (end) return { ok: true, state: { ...state, toMove: null, offer: null, end }, events: [...events, { type: 'ended', ...end }] };
    return { ok: true, state, events };
  },

  projectView({ positions, did, ...s }) {
    const b = boardOf(s);
    const last = s.toMove === null ? [] : closing({ ...s, positions, did }, b, b.legal());
    return { ...s, check: s.toMove !== null && b.check(), last: last.map(({ ply, end }) => ({ from: name(from(ply)), to: name(to(ply)), ...end })) };
  },

  computeBotMove(s, seat, rng, difficulty: BotDifficulty = 'normal') {
    const b = boardOf(s);
    const legal = b.legal();
    // A move that would lose the game by the rule on repeating is never worth making while there is another.
    const lost = closing(s, b, legal).filter(({ end }) => end.winner !== null && end.winner !== seat).map(({ ply }) => ply);
    const open = legal.filter((m) => !lost.includes(m));
    const chosen = choose({ board: b, legal: open.length ? open : legal, past: s.positions.map((key, i) => ({ key, check: s.did[i] === '+' })), offered: s.offer === other(s, seat) }, rng, difficulty);
    return typeof chosen === 'number' ? asMove(chosen) : { kind: chosen };
  },

  handleAbandon: (s) => s,

  outcome(s) {
    if (!s.end) return null;
    return { winners: s.end.winner === null ? [...s.seats] : [s.end.winner] };
  },
};

export default xiangqi as unknown as Game<Json, Json, Json>;
