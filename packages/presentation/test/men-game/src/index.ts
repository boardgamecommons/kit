// The smallest whole game with men that move, take, jump in chains and are promoted. White against Black, or White alone. Whoever takes the
// other king wins; otherwise the most men after 60 turns.
import type { Game, SeatId } from '@boardgamecommons/core';
import { search, type Duel } from '@boardgamecommons/tabletop';
import { after, movesOf, takes, type Board, type Kind, type Man, type Move } from './board.ts';

export type State = { seats: SeatId[]; board: Board; turn: number; taken: Man[]; last: string[] };

const START: [string, Man['shade'], Kind][] = [
  ['e1', 'white', 'king'], ['a1', 'white', 'rook'], ['g7', 'white', 'pawn'], ['c3', 'white', 'man'],
  ['c8', 'black', 'king'], ['a6', 'black', 'rook'], ['h5', 'black', 'pawn'], ['d4', 'black', 'man'], ['d6', 'black', 'man'], ['f4', 'black', 'man'],
];
const LAST = 60;
const WORTH: Record<Kind, number> = { king: 1000, queen: 9, rook: 5, knight: 3, pawn: 1, man: 2 };

const worth = (board: Board, shade: string) => Object.values(board).reduce((sum, m) => sum + (m.shade === shade ? WORTH[m.kind] : -WORTH[m.kind]), 0);
const kings = (board: Board) => Object.values(board).filter((m) => m.kind === 'king');
type At = { board: Board; shade: Man['shade'] };
const duel: Duel<At, Move> = {
  moves: ({ board, shade }) => (kings(board).length < 2 ? [] : movesOf(board, shade)),
  after: ({ board, shade }, move) => ({ board: after(board, move), shade: shade === 'white' ? 'black' : 'white' }),
  score: ({ board, shade }) => worth(board, shade) * 100,
  promise: ({ board }, move) => takes(board, move).reduce((sum, s) => sum + WORTH[board[s].kind], 0),
  loud: ({ board }, move) => takes(board, move).length > 0,
};

const shadeOf = (s: State, seat: SeatId): Man['shade'] => (seat === s.seats[0] ? 'white' : 'black');
const over = (s: State) => s.turn >= LAST || kings(s.board).length < 2 || !movesOf(s.board, s.seats.length > 1 && s.turn % 2 ? 'black' : 'white').length;

const game: Game<State, Move, State> = {
  id: 'men-game',
  name: 'Men fixture',
  minSeats: 1,
  maxSeats: 2,
  setup: ({ seats }) => ({ seats: [...seats], board: Object.fromEntries(START.map(([square, shade, kind], i) => [square, { id: `m${i}`, shade, kind }])), turn: 0, taken: [], last: [] }),
  activeSeats: (s) => (over(s) ? [] : [s.seats[s.turn % s.seats.length]]),
  getLegalMoves: (s, seat) => (game.activeSeats(s).includes(seat) ? movesOf(s.board, shadeOf(s, seat)) : []),
  applyMove(s, seat, move) {
    const legal = game.getLegalMoves(s, seat).some((m) => JSON.stringify([m.path, m.to]) === JSON.stringify([move?.path, move?.to]));
    if (!legal) return { ok: false, error: 'That man does not move that way.' };
    const taken = takes(s.board, move).map((square) => s.board[square]);
    return { ok: true, state: { ...s, board: after(s.board, move), turn: s.turn + 1, taken: [...s.taken, ...taken], last: move.path }, events: [{ type: 'moved', seat, path: move.path, taken: taken.length }] };
  },
  projectView: (s) => s,
  computeBotMove: (s, seat, rng, difficulty = 'normal') => search(duel, { board: s.board, shade: shadeOf(s, seat) }, { budget: difficulty === 'hard' ? 600 : 150, slip: difficulty === 'easy' ? 0.4 : 0, rng })!,
  handleAbandon: (s) => s,
  outcome(s) {
    if (!over(s)) return null;
    const lead = worth(s.board, 'white');
    return { winners: s.seats.filter((_, i) => (i ? lead < 0 : lead > 0)), scores: {} };
  },
};
export default game;
