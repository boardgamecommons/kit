// Crosslight: a small tactics game to change. Two players, four lamps each, on a harbour wall of 7 by 7 squares.
// On your turn slide one lamp up to two squares, then point it. A beam shines straight ahead until it meets a pillar, a lamp or the edge.
// A lamp caught in two rival beams goes out. Leave your rival fewer than two lamps, or hold more when the oil runs dry.
import type { Game, GameEvent, MoveResult, SeatId } from '@boardgamecommons/core';
import { GAME_ID, GAME_NAME } from './id.ts';

export const SIZE = 7;
/** How many moves the oil lasts, both players together. */
export const OIL = 40;
const REACH = 2;
export const PILLARS = ['3,1', '1,3', '5,3', '3,5'];
/** Up, right, down, left. */
export const AHEAD = [[0, -1], [1, 0], [0, 1], [-1, 0]] as const;

export type Lamp = { id: string; seat: SeatId; x: number; y: number; face: number };
export type State = { seats: SeatId[]; turn: number; moves: number; lamps: Lamp[] };
export type Move = { lamp: string; to: string; face: number };
/** Where a beam goes, square by square, and the lamp it stops on. */
export type Beam = { lamp: string; seat: SeatId; squares: string[]; hits: string | null };

const key = (x: number, y: number) => `${x},${y}`;
/** Squares are named like a chessboard's: A1 is the lower left one. */
export const nameOf = (at: string): string => `${'ABCDEFG'[Number(at[0])]}${SIZE - Number(at[2])}`;
export const FACES = ['up', 'right', 'down', 'left'];
const open = (x: number, y: number) => x >= 0 && y >= 0 && x < SIZE && y < SIZE && !PILLARS.includes(key(x, y));

export function beamOf(lamps: Lamp[], from: Lamp): Beam {
  const [dx, dy] = AHEAD[from.face];
  const squares: string[] = [];
  let hits: string | null = null;
  for (let [x, y] = [from.x + dx, from.y + dy]; open(x, y) && !hits; [x, y] = [x + dx, y + dy]) {
    squares.push(key(x, y));
    hits = lamps.find((l) => l.id !== from.id && l.x === x && l.y === y)?.id ?? null;
  }
  return { lamp: from.id, seat: from.seat, squares, hits };
}

/** How many rival beams each lamp is caught in. */
export function litBy(lamps: Lamp[]): Record<string, number> {
  const count = Object.fromEntries(lamps.map((l) => [l.id, 0]));
  for (const from of lamps) {
    const { hits } = beamOf(lamps, from);
    if (hits && lamps.find((l) => l.id === hits)!.seat !== from.seat) count[hits]++;
  }
  return count;
}

/** The lamps after a move, and those it puts out. The table asks this too, to show a move before it is made. */
export function play(lamps: Lamp[], move: Move): { lamps: Lamp[]; out: Lamp[] } {
  const [x, y] = move.to.split(',').map(Number);
  const moved = lamps.map((l) => (l.id === move.lamp ? { ...l, x, y, face: move.face } : l));
  const lit = litBy(moved);
  return { lamps: moved.filter((l) => lit[l.id] < 2), out: moved.filter((l) => lit[l.id] >= 2) };
}

const left = (s: State, seat: SeatId) => s.lamps.filter((l) => l.seat === seat).length;
const over = (s: State) => s.moves >= OIL || s.seats.some((x) => left(s, x) < 2);

const game: Game<State, Move, any> = {
  id: GAME_ID,
  name: GAME_NAME,
  minSeats: 2,
  maxSeats: 2,
  setup: ({ seats }) => ({
    seats: [...seats],
    turn: 0,
    moves: 0,
    // The same position from either side, turned half round.
    lamps: seats.flatMap((seat, i) => [0, 2, 4, 5].map((x, n) => (i === 0 ? { id: `a${n + 1}`, seat, x, y: 6, face: 0 } : { id: `b${n + 1}`, seat, x: 6 - x, y: 0, face: 2 }))),
  }),
  activeSeats: (s) => (over(s) ? [] : [s.seats[s.turn]]),
  getLegalMoves(s, seat) {
    if (!game.activeSeats(s).includes(seat)) return [];
    const moves: Move[] = [];
    for (const l of s.lamps) {
      if (l.seat !== seat) continue;
      const free = (x: number, y: number) => open(x, y) && !s.lamps.some((o) => o.id !== l.id && o.x === x && o.y === y);
      const stops: [number, number][] = [[l.x, l.y]];
      for (const [dx, dy] of AHEAD) for (let n = 1; n <= REACH && free(l.x + dx * n, l.y + dy * n); n++) stops.push([l.x + dx * n, l.y + dy * n]);
      for (const [x, y] of stops)
        AHEAD.forEach(([dx, dy], face) => {
          // It must shine on something: never straight into a wall or one of your own lamps.
          const next = s.lamps.find((o) => o.id !== l.id && o.x === x + dx && o.y === y + dy);
          if (!open(x + dx, y + dy) || next?.seat === seat) return;
          if (x === l.x && y === l.y && face === l.face) return;
          moves.push({ lamp: l.id, to: key(x, y), face });
        });
    }
    return moves;
  },
  applyMove(s, seat, move): MoveResult<State> {
    const legal = game.getLegalMoves(s, seat).some((m) => m.lamp === move.lamp && m.to === move.to && m.face === move.face);
    if (!legal) return { ok: false, error: 'A lamp slides up to two clear squares, then faces an open one.' };
    const { lamps, out } = play(s.lamps, move);
    const events: GameEvent[] = [
      { type: 'shine', seat, ...move, summary: `moves to ${nameOf(move.to)}, facing ${FACES[move.face]}` },
      ...out.map((l) => ({ type: 'out', seat: l.seat, lamp: l.id, at: key(l.x, l.y), summary: `puts out the lamp on ${nameOf(key(l.x, l.y))}` })),
    ];
    return { ok: true, state: { ...s, lamps, moves: s.moves + 1, turn: 1 - s.turn }, events };
  },
  // Nothing is hidden, so everyone sees the whole state.
  projectView: (s) => s,
  // The bot looks one move ahead: put lamps out, keep its own out of beams, and catch rivals in one.
  computeBotMove(s, seat, rng) {
    const moves = game.getLegalMoves(s, seat);
    let [best, top] = [moves[0], -Infinity];
    for (const m of moves) {
      const { lamps, out } = play(s.lamps, m);
      const lit = litBy(lamps);
      let worth = rng.next() * 0.6;
      for (const l of out) worth += l.seat === seat ? -10 : 10;
      for (const l of lamps) worth += lit[l.id] * (l.seat === seat ? -1.2 : 1) - (l.seat === seat ? Math.abs(l.y - 3) * 0.12 : 0);
      if (worth > top) [best, top] = [m, worth];
    }
    return best;
  },
  handleAbandon: (s) => s,
  outcome(s) {
    if (!over(s)) return null;
    const scores = Object.fromEntries(s.seats.map((x) => [x, left(s, x)]));
    const most = Math.max(...Object.values(scores));
    return { winners: s.seats.filter((x) => scores[x] === most), scores };
  },
  secretsFor: () => [],
};

export default game;
