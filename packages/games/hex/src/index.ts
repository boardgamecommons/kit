// Hex (public domain), 11×11 unless the table picks another size, with the swap rule. s0 joins top to bottom and moves first; s1 joins left to right.
import { mcts, mctsOptionsForDifficulty, type BotDifficulty, type Game, type Json, type MoveResult, type Rng, type SeatId } from '@boardgamecommons/core';
import { hexGrid, type HexGrid } from '@boardgamecommons/tabletop';

/** Playouts per bot move: about 3 ms in Node and 90 ms in the QuickJS sandbox, where an all-bot table must finish in seconds. */
const ITERATIONS = 100;

export type State = { board: HexGrid; seats: SeatId[]; toMove: SeatId; ply: number; swapped: boolean; winner: SeatId | null };
export type Move = { kind: 'place'; q: number; r: number } | { kind: 'swap' };

const other = (s: State, seat: SeatId) => (seat === s.seats[0] ? s.seats[1] : s.seats[0]);
const canSwap = (s: State, seat: SeatId) => s.ply === 1 && seat === s.seats[1];
const joined = (s: State, seat: SeatId) => (seat === s.seats[0] ? hexGrid.connected(s.board, seat, 'top', 'bottom') : hexGrid.connected(s.board, seat, 'left', 'right'));

/** Fills every empty cell alternately from `toMove`; a full Hex board has exactly one winner, so one check decides it. */
function rollout(s: State, rng: Rng): SeatId[] {
  const cells = [...s.board.cells];
  let who = s.toMove;
  for (const i of rng.shuffle(cells.flatMap((c, i) => (c === null ? [i] : [])))) {
    cells[i] = who;
    who = other(s, who);
  }
  return [hexGrid.connected({ n: s.board.n, cells }, s.seats[0], 'top', 'bottom') ? s.seats[0] : s.seats[1]];
}

const hex: Game<State, Move, State> = {
  id: 'hex',
  name: 'Hex',
  minSeats: 2,
  maxSeats: 2,
  options: [{ id: 'size', label: 'Board size', kind: 'range', min: 7, max: 13, step: 2, default: 11 }],
  setup: ({ seats, options }) => ({ board: hexGrid.create((options?.size as number | undefined) ?? 11), seats: seats.slice(0, 2), toMove: seats[0], ply: 0, swapped: false, winner: null }),
  activeSeats: (s) => (s.winner ? [] : [s.toMove]),
  getLegalMoves(s, seat) {
    if (s.winner || seat !== s.toMove) return [];
    const moves: Move[] = [];
    const { n } = s.board;
    for (let r = 0; r < n; r++) for (let q = 0; q < n; q++) if (hexGrid.get(s.board, q, r) === null) moves.push({ kind: 'place', q, r });
    if (canSwap(s, seat)) moves.push({ kind: 'swap' });
    return moves;
  },
  applyMove(s, seat, move, _rng): MoveResult<State> {
    const no = (error: string) => ({ ok: false as const, error });
    if (s.winner) return no('The game is over, so no more moves can be made.');
    if (seat !== s.toMove) return no('It is not your turn yet.');
    const m = move as { kind?: unknown; q?: unknown; r?: unknown } | null;
    if (m === null || typeof m !== 'object' || Array.isArray(m)) return no('That is not a move. Place a stone on an empty cell, or swap on your first move.');
    if (m.kind === 'swap') {
      if (!canSwap(s, seat)) return no('You can only swap on your first move.');
      const i = s.board.cells.findIndex((c) => c !== null);
      const [q, r] = [i % s.board.n, Math.floor(i / s.board.n)];
      // Mirroring across the long diagonal turns the first player's stone into the same position for the second.
      const board = hexGrid.set(hexGrid.set(s.board, q, r, null), r, q, seat);
      return { ok: true, state: { ...s, board, toMove: other(s, seat), ply: s.ply + 1, swapped: true }, events: [{ type: 'swapped', seat, q: r, r: q, fromQ: q, fromR: r }] };
    }
    if (m.kind !== 'place') return no('Unknown move. Place a stone on an empty cell, or swap on your first move.');
    const { q, r } = m;
    if (typeof q !== 'number' || typeof r !== 'number' || !Number.isInteger(q) || !Number.isInteger(r)) return no('Choose a cell with whole-number q and r.');
    if (!hexGrid.inBounds(s.board, q, r)) return no('That cell is off the board.');
    if (hexGrid.get(s.board, q, r) !== null) return no('That cell is already taken.');
    const board = hexGrid.set(s.board, q, r, seat);
    const won = joined({ ...s, board }, seat);
    return {
      ok: true,
      state: { ...s, board, toMove: other(s, seat), ply: s.ply + 1, winner: won ? seat : null },
      events: [{ type: 'placed', seat, q, r }, ...(won ? [{ type: 'won', seat }] : [])],
    };
  },
  projectView: (s) => s,
  computeBotMove: (s, seat, rng, difficulty?: BotDifficulty) =>
    mcts(hex, s, seat, rng, mctsOptionsForDifficulty(difficulty, { baseIterations: ITERATIONS, maxIterations: 250, rollout })),
  handleAbandon: (s) => s,
  outcome: (s) => (s.winner ? { winners: [s.winner] } : null),
};

export default hex as unknown as Game<Json, Json, Json>;
