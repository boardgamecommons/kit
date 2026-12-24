// Chess (public domain), by the FIDE Laws: castling, taking in passing, promotion, and every way to draw. Rules in ../RULES.md. s0 is White.
import type { BotDifficulty, Game, GameEvent, Json, MoveResult, SeatId } from '@boardgamecommons/core';
import { squareGrid, type SquareGrid } from '@boardgamecommons/tabletop';
import { becomes, BISHOP, Board, castles, from, KING, KNIGHT, LETTERS, manOf, name, passing, PAWN, QUEEN, rights, ROOK, square, to, written, type Ply } from './board.ts';
import { choose } from './bot.ts';

export type Kind = 'pawn' | 'knight' | 'bishop' | 'rook' | 'queen' | 'king';
export type Promotion = Exclude<Kind, 'pawn' | 'king'>;
/** How a game ended. */
export type Ending = 'checkmate' | 'resigned' | 'stalemate' | 'agreed' | 'threefold' | 'fifty' | 'fivefold' | 'seventy-five' | 'dead';

export type State = {
  /** Each square holds a man or null, a8 first. A man is his letter, capitals for White, and the square he started on, such as `Pe2`: the
   * square is his for the whole game, and a pawn that is promoted keeps it. */
  board: SquareGrid;
  /** White, then Black. */
  seats: SeatId[];
  /** Null once the game is over. */
  toMove: SeatId | null;
  /** Castling still allowed, such as KQkq. */
  castling: string;
  /** The square where a pawn may be taken in passing. */
  passing: string | null;
  /** Moves by either player since a man was taken or a pawn moved. */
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
  end: { how: Ending; winner: SeatId | null } | null;
};
export type Move = { kind: 'move'; from: string; to: string; becomes?: Promotion } | { kind: 'offer' } | { kind: 'accept' } | { kind: 'claim' } | { kind: 'resign' };
/** What everyone sees. `check` is whether the player to move is in check. */
export type View = Omit<State, 'positions'> & { check: boolean };

export const KINDS: Kind[] = ['pawn', 'pawn', 'knight', 'bishop', 'rook', 'queen', 'king'];
const PROMOTIONS: Promotion[] = ['queen', 'rook', 'bishop', 'knight'];
/** A player may offer a draw once in this many of their own moves. */
const OFFER_EVERY = 10;

/** A square of the state's board from its number on `Board`, and back. */
const cell = (sq: number) => (sq >> 4) * 8 + (sq & 7);

export function boardOf(s: Pick<State, 'board' | 'seats' | 'toMove' | 'castling' | 'passing' | 'quiet' | 'ply'>): Board {
  const b = new Board();
  s.board.cells.forEach((man, i) => man && b.put((i >> 3) * 16 + (i & 7), manOf((man as string)[0])));
  b.side = s.ply % 2 ? 1 : 0;
  b.castling = rights(s.castling);
  b.passed = square(s.passing);
  b.quiet = s.quiet;
  return b;
}

const asMove = (m: Ply): Move => ({ kind: 'move', from: name(from(m)), to: name(to(m)), ...(becomes(m) ? { becomes: KINDS[becomes(m)] as Promotion } : {}) });
const other = (s: State, seat: SeatId) => (seat === s.seats[0] ? s.seats[1] : s.seats[0]);
const times = (positions: number[], key: number) => positions.reduce((n, k) => n + Number(k === key), 0);

/** The draw a player may claim now: the position has come up three times, or fifty moves have gone by for each player with nothing taken and
 * no pawn moved, or their next move can make it so. */
export function claim(s: State, b: Board, legal: readonly Ply[]): 'threefold' | 'fifty' | null {
  if (s.quiet >= 100) return 'fifty';
  if (times(s.positions, s.positions[s.positions.length - 1]) >= 3) return 'threefold';
  const quiet = (m: Ply) => b.at[to(m)] === 0 && (b.at[from(m)] & 7) !== PAWN;
  if (s.quiet === 99 && legal.some(quiet)) return 'fifty';
  if (!s.positions.some((k, i) => s.positions.indexOf(k) !== i)) return null;
  const again = legal.some((m) => {
    if (!quiet(m)) return false;
    b.play(m);
    const n = times(s.positions, b.key);
    b.back();
    return n >= 2;
  });
  return again ? 'threefold' : null;
}

/** What a player may do beside moving a man. */
function beside(s: State, seat: SeatId, b: Board, legal: readonly Ply[]): Move[] {
  const out: Move[] = [];
  if (s.offer !== null && s.offer !== seat) out.push({ kind: 'accept' });
  if (claim(s, b, legal)) out.push({ kind: 'claim' });
  if (s.offer === null && s.ply >= s.offers[seat]) out.push({ kind: 'offer' });
  out.push({ kind: 'resign' });
  return out;
}

const A: Record<number, string> = { [PAWN]: 'A pawn', [KNIGHT]: 'A knight', [BISHOP]: 'A bishop', [ROOK]: 'A rook', [QUEEN]: 'A queen', [KING]: 'A king' };

/** Why a man can't go there, in words that help. */
function why(b: Board, a: number, z: number): string {
  if (a < 0 || z < 0) return 'That square is not on the board.';
  const man = b.at[a];
  if (!man) return 'There is nothing on that square to move.';
  if (man >> 3 !== b.side) return 'That is the other player’s piece.';
  if (a === z) return b.check() ? 'You are in check, and moving that piece doesn’t help.' : b.moves().some((m) => from(m) === a) ? 'Moving that piece would leave your king in check.' : 'That piece has nowhere to go yet.';
  if (b.at[z] && b.at[z] >> 3 === b.side) return 'Your own piece stands there.';
  if (b.moves().some((m) => from(m) === a && to(m) === z)) return b.check() ? 'Your king would still be in check.' : 'That would leave your king in check.';
  const kind = man & 7;
  if (kind === KING && a >> 4 === z >> 4 && Math.abs(a - z) === 2 && (a & 7) === 4) {
    const right = b.side ? (z > a ? 4 : 8) : z > a ? 1 : 2;
    if (!(b.castling & right)) return 'You can’t castle there: the king or that rook has moved.';
    if (b.check()) return 'You can’t castle out of check.';
    return (z > a ? [1, 2] : [-1, -2, -3]).some((d) => b.at[a + d]) ? 'You can’t castle: something stands between the king and the rook.' : 'You can’t castle through a square that is attacked.';
  }
  return `${A[kind]} can’t go there.`;
}

const chess: Game<State, Move, View> = {
  id: 'chess',
  name: 'Chess',
  minSeats: 2,
  maxSeats: 2,

  setup({ seats }) {
    let board = squareGrid.create(8, 8);
    for (let x = 0; x < 8; x++)
      for (const [y, letter] of [[0, 'rnbqkbnr'[x]], [1, 'p'], [6, 'P'], [7, 'RNBQKBNR'[x]]] as const) board = squareGrid.set(board, x, y, `${letter}${'abcdefgh'[x]}${8 - y}`);
    const [white, black] = seats;
    const s: State = { board, seats: [white, black], toMove: white, castling: 'KQkq', passing: null, quiet: 0, ply: 0, taken: [], offer: null, offers: { [white]: 0, [black]: 0 }, positions: [], end: null };
    return { ...s, positions: [boardOf(s).key] };
  },

  activeSeats: (s) => (s.toMove === null ? [] : [s.toMove]),

  getLegalMoves(s, seat) {
    if (seat !== s.toMove) return [];
    const b = boardOf(s);
    const legal = b.legal();
    return [...legal.map(asMove), ...beside(s, seat, b, legal)];
  },

  applyMove(s, seat, move): MoveResult<State> {
    const no = (error: string) => ({ ok: false as const, error });
    if (s.toMove === null) return no('The game is over, so no more moves can be made.');
    if (seat !== s.toMove) return no('It is not your turn yet.');
    const m = move as { kind?: unknown; from?: unknown; to?: unknown; becomes?: unknown } | null;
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
    const b = boardOf(s);
    const legal = b.legal();
    if (m.kind === 'claim') {
      const how = claim(s, b, legal);
      return how ? over(how, null, [{ type: 'claimed', seat, how }]) : no('There is no draw to claim yet.');
    }
    if (m.kind !== 'move') return no('Move one of your pieces.');
    const [a, z] = [square(m.from), square(m.to)];
    const ways = legal.filter((o) => from(o) === a && to(o) === z);
    if (!ways.length) return no(why(b, a, z));
    const ply = ways.find((o) => (becomes(o) ? KINDS[becomes(o)] : undefined) === m.becomes);
    if (ply === undefined) return no(becomes(ways[0]) ? 'Choose what the pawn becomes.' : 'Only a pawn that reaches the far side becomes something else.');

    // The same move on the men themselves, who keep their names.
    const cells = [...s.board.cells] as (string | null)[];
    const man = cells[cell(a)]!;
    const eaten = passing(ply) ? cell((a & 0x70) + (z & 7)) : cell(z);
    const taken = cells[eaten];
    const san = b.written(ply, legal);
    cells[eaten] = cells[cell(a)] = null;
    cells[cell(z)] = becomes(ply) ? (b.side ? LETTERS[becomes(ply)].toLowerCase() : LETTERS[becomes(ply)]) + man.slice(1) : man;
    if (castles(ply)) {
      const [corner, beside] = z > a ? [z + 1, z - 1] : [z - 2, z + 1];
      [cells[cell(beside)], cells[cell(corner)]] = [cells[cell(corner)], null];
    }
    b.play(ply);
    b.settle();

    const { key } = b;
    const positions = b.quiet ? [...s.positions, key] : [key];
    const check = b.check();
    const state: State = {
      ...s, board: { ...s.board, cells }, toMove: rival, castling: written(b.castling), passing: b.passed < 0 ? null : name(b.passed), quiet: b.quiet, ply: s.ply + 1,
      taken: taken ? [...s.taken, taken] : s.taken, positions,
      // An offer stands until the other player has answered it, by accepting or by moving.
      offer: s.offer === seat ? seat : null,
    };
    const events: GameEvent[] = [
      {
        type: 'moved', seat, man: KINDS[manOf(man[0]) & 7], from: name(a), to: name(z), san,
        ...(taken ? { taken: KINDS[manOf(taken[0]) & 7] } : {}),
        ...(becomes(ply) ? { becomes: m.becomes as Promotion } : {}),
        ...(castles(ply) ? { castled: z > a ? 'king' : 'queen' } : {}),
        ...(passing(ply) ? { passing: true } : {}),
        ...(check ? { check: true } : {}),
      },
      ...(s.offer === rival ? [{ type: 'declined', seat }] : []),
    ];
    const end: State['end'] = !b.canMove()
      ? check ? { how: 'checkmate', winner: seat } : { how: 'stalemate', winner: null }
      : b.dead() ? { how: 'dead', winner: null }
      : times(positions, key) >= 5 ? { how: 'fivefold', winner: null }
      : b.quiet >= 150 ? { how: 'seventy-five', winner: null }
      : null;
    if (end) return { ok: true, state: { ...state, toMove: null, offer: null, end }, events: [...events, { type: 'ended', ...end }] };
    return { ok: true, state, events };
  },

  projectView({ positions: _p, ...s }) {
    return { ...s, check: boardOf(s).check() };
  },

  computeBotMove(s, seat, rng, difficulty: BotDifficulty = 'normal') {
    const b = boardOf(s);
    const legal = b.legal();
    const chosen = choose({ board: b, legal, positions: s.positions, offered: s.offer === other(s, seat), mayClaim: claim(s, b, legal) !== null }, rng, difficulty);
    return typeof chosen === 'number' ? asMove(chosen) : { kind: chosen };
  },

  handleAbandon: (s) => s,

  outcome(s) {
    if (!s.end) return null;
    return { winners: s.end.winner === null ? [...s.seats] : [s.end.winner] };
  },
};

export { PROMOTIONS };
export default chess as unknown as Game<Json, Json, Json>;
