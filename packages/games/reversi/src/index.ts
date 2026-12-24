// Reversi (public domain): 8×8, four discs crossed in the middle, Black first. Rules in ../RULES.md. s0 is Black.
import type { BotDifficulty, Game, GameEvent, Json, MoveResult, SeatId } from '@boardgamecommons/core';
import { squareGrid, type SquareGrid } from '@boardgamecommons/tabletop';
import { flips, N, openSquares, type Cells, type Side } from './board.ts';
import { chooseSquare } from './bot.ts';

export type State = {
  /** Each square holds the seat whose colour is up, or null. */
  board: SquareGrid;
  /** Black, then White. */
  seats: SeatId[];
  /** Null once neither player can move. */
  toMove: SeatId | null;
  ply: number;
};
export type Move = { kind: 'place'; x: number; y: number };

const sideOf = (s: State, seat: SeatId): Side => (seat === s.seats[0] ? 1 : 2);
export const cellsOf = (board: SquareGrid, seats: SeatId[]): Cells => Int8Array.from(board.cells, (c) => (c === null ? 0 : c === seats[0] ? 1 : 2));
const discs = (s: State, seat: SeatId) => s.board.cells.filter((c) => c === seat).length;

const reversi: Game<State, Move, State> = {
  id: 'reversi',
  name: 'Reversi',
  minSeats: 2,
  maxSeats: 2,

  setup({ seats }) {
    const [black, white] = seats;
    let board = squareGrid.create(N, N);
    for (const [x, y, seat] of [[3, 3, white], [4, 4, white], [4, 3, black], [3, 4, black]] as const) board = squareGrid.set(board, x, y, seat);
    return { board, seats: [black, white], toMove: black, ply: 0 };
  },

  activeSeats: (s) => (s.toMove === null ? [] : [s.toMove]),

  getLegalMoves(s, seat) {
    if (seat !== s.toMove) return [];
    return openSquares(cellsOf(s.board, s.seats), sideOf(s, seat)).map((i) => ({ kind: 'place', x: i % N, y: Math.floor(i / N) }));
  },

  applyMove(s, seat, move): MoveResult<State> {
    const no = (error: string) => ({ ok: false as const, error });
    if (s.toMove === null) return no('The game is over, so no more moves can be made.');
    if (seat !== s.toMove) return no('It is not your turn yet.');
    const m = move as { kind?: unknown; x?: unknown; y?: unknown } | null;
    if (m === null || typeof m !== 'object' || Array.isArray(m) || m.kind !== 'place') return no('Place a disc on an empty square.');
    const { x, y } = m;
    if (typeof x !== 'number' || typeof y !== 'number' || !squareGrid.inBounds(s.board, x, y)) return no('That square is not on the board.');
    const i = y * N + x;
    if (s.board.cells[i] !== null) return no('That square is taken.');
    const turned = flips(cellsOf(s.board, s.seats), i, sideOf(s, seat));
    if (!turned.length) return no('A disc there would turn nothing over.');
    const cells = [...s.board.cells];
    for (const j of [i, ...turned]) cells[j] = seat;
    const board = { ...s.board, cells };
    const events: GameEvent[] = [{ type: 'placed', seat, x, y, turned: turned.length }];
    // A player with nowhere to play is passed over. When neither can play, the game is over.
    const rival = s.seats[0] === seat ? s.seats[1] : s.seats[0];
    const can = (who: SeatId) => openSquares(cellsOf(board, s.seats), sideOf(s, who)).length > 0;
    const toMove = can(rival) ? rival : can(seat) ? seat : null;
    if (toMove === seat) events.push({ type: 'skipped', seat: rival });
    const state: State = { ...s, board, toMove, ply: s.ply + 1 };
    if (toMove === null) events.push({ type: 'ended', discs: [discs(state, s.seats[0]), discs(state, s.seats[1])] });
    return { ok: true, state, events };
  },

  projectView: (s) => s,

  computeBotMove(s, seat, rng, difficulty: BotDifficulty = 'normal') {
    const i = chooseSquare(cellsOf(s.board, s.seats), sideOf(s, seat), rng, difficulty);
    return { kind: 'place', x: i % N, y: Math.floor(i / N) };
  },

  handleAbandon: (s) => s,

  outcome(s) {
    if (s.toMove !== null) return null;
    const scores = Object.fromEntries(s.seats.map((seat) => [seat, discs(s, seat)]));
    const most = Math.max(...Object.values(scores));
    return { winners: s.seats.filter((seat) => scores[seat] === most), scores };
  },
};

export default reversi as unknown as Game<Json, Json, Json>;
