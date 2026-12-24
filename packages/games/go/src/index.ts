// Go (public domain) at 9×9, 13×13 and 19×19: area scoring, komi, handicap, no repeated position, and dead stones settled by agreement.
// Rules in ../RULES.md. s0 is Black.
import type { BotDifficulty, Game, GameEvent, Json, MoveResult, OptionValues, SeatId } from '@boardgamecommons/core';
import { squareGrid, type SquareGrid } from '@boardgamecommons/tabletop';
import { area, attempt, cellsOf, coord, handicapPoints, keyOf, openPoints, read, type Position, type Side } from './board.ts';
import { chooseMove } from './bot.ts';

export type Phase = 'play' | 'count' | 'over';
export type State = {
  /** Each point holds the seat whose stone lies there, or null. */
  board: SquareGrid;
  /** Black, then White. */
  seats: SeatId[];
  toMove: SeatId;
  ply: number;
  phase: Phase;
  komi: number;
  handicap: number;
  /** Stones each seat has taken. */
  taken: { [seat: string]: number };
  /** Passes in a row. */
  passes: number;
  /** Points of the stones marked dead, in board order. */
  dead: number[];
  /** The first stone of every chain whose mark has changed in this count. */
  marked: number[];
  /** Marks made or taken back in this count. Agreeing names it, so nobody agrees to marks they have not seen. */
  marks: number;
  /** Seats that accept the marks as they are. */
  agreed: SeatId[];
  /** Someone chose to play on instead of agreeing, so the next two passes end the game with every stone alive. */
  playedOn: boolean;
  /** The key of every position so far. */
  history: number[];
};
export type Move = { kind: 'place'; x: number; y: number } | { kind: 'pass' } | { kind: 'mark'; x: number; y: number } | { kind: 'agree'; marks: number } | { kind: 'resume' };
/** What everyone sees. `area` and `scores` come with the count. */
export type View = Omit<State, 'history' | 'marked'> & { area?: (SeatId | null)[]; scores?: { [seat: string]: number } };

const sideOf = (s: State, seat: SeatId): Side => (seat === s.seats[0] ? 1 : 2);
const other = (s: State, seat: SeatId) => (seat === s.seats[0] ? s.seats[1] : s.seats[0]);
const position = (s: State): Position => read(cellsOf(s.board, s.seats), s.board.w);
/** No real game comes near this: 243 moves at 9×9 and 1,083 at 19×19. It bounds a game that never settles. */
const moveLimit = (s: State) => 3 * s.board.w * s.board.h;

function count(s: State): { area: (SeatId | null)[]; scores: { [seat: string]: number } } {
  const owner = area(cellsOf(s.board, s.seats), s.board.w, s.dead);
  const points = [0, 0, 0];
  for (const o of owner) points[o]++;
  return { area: Array.from(owner, (o) => (o ? s.seats[o - 1] : null)), scores: { [s.seats[0]]: points[1], [s.seats[1]]: points[2] + s.komi } };
}

function finish(s: State, events: GameEvent[]): MoveResult<State> {
  const { scores } = count(s);
  const [black, white] = s.seats;
  const seat = scores[black] > scores[white] ? black : white;
  return { ok: true, state: { ...s, phase: 'over' }, events: [...events, { type: 'won', seat, by: Math.abs(scores[black] - scores[white]) }] };
}

/** Ends the turn, and the game if it has gone on past its limit. */
const turn = (s: State, seat: SeatId, events: GameEvent[]): MoveResult<State> => {
  const state = { ...s, toMove: other(s, seat), ply: s.ply + 1 };
  return state.ply >= moveLimit(state) ? finish(state, events) : { ok: true, state, events };
};

const WHY = {
  taken: 'There is already a stone there.',
  suicide: 'A stone there would have no liberties.',
  repeat: 'That would bring back an earlier position. Play somewhere else first.',
};

function refuse(s: State, seat: SeatId, m: { kind?: unknown; marks?: unknown } | null): string | null {
  if (s.phase === 'over') return 'The game is over, so no more moves can be made.';
  if (m === null || typeof m !== 'object' || Array.isArray(m)) return 'That is not a move.';
  if (s.phase === 'play') {
    if (seat !== s.toMove) return 'It is not your turn yet.';
    return m.kind === 'place' || m.kind === 'pass' ? null : 'Place a stone or pass.';
  }
  if (s.agreed.includes(seat)) return 'You have already agreed. The other player decides now.';
  if (m.kind === 'agree' && m.marks !== s.marks) return 'The marks have changed. Look again, then agree.';
  return m.kind === 'mark' || m.kind === 'agree' || m.kind === 'resume' ? null : 'Mark the dead stones, agree, or play on.';
}

const go: Game<State, Move, View> = {
  id: 'go',
  name: 'Go',
  minSeats: 2,
  maxSeats: 2,
  options: [
    { id: 'size', label: 'Board', kind: 'choice', choices: [{ value: 'small', label: '9×9' }, { value: 'medium', label: '13×13' }, { value: 'full', label: '19×19' }], default: 'small' },
    { id: 'handicap', label: 'Black’s handicap', kind: 'choice', choices: [{ value: 'none', label: 'None' }, ...[2, 3, 4, 5, 6, 9].map((n) => ({ value: `stones${n}`, label: `${n} stones` }))], default: 'none' },
    {
      id: 'komi',
      label: 'White’s komi',
      kind: 'choice',
      choices: [{ value: 'usual', label: '7.5, or 0.5 with a handicap' }, { value: 'k75', label: '7.5' }, { value: 'k65', label: '6.5' }, { value: 'k55', label: '5.5' }, { value: 'k05', label: '0.5' }],
      default: 'usual',
    },
  ],

  setup({ seats, options }) {
    const o: OptionValues = options ?? {};
    const n = { small: 9, medium: 13, full: 19 }[(o.size as string | undefined) ?? 'small'] ?? 9;
    const handicap = Number(String(o.handicap ?? 'none').replace(/\D/g, ''));
    const komi = o.komi === undefined || o.komi === 'usual' ? (handicap ? 0.5 : 7.5) : Number(String(o.komi).slice(1)) / 10;
    let board = squareGrid.create(n, n);
    for (const i of handicapPoints(n, handicap)) board = squareGrid.set(board, i % n, Math.floor(i / n), seats[0]);
    const s: State = {
      board, seats: seats.slice(0, 2), toMove: seats[handicap ? 1 : 0], ply: 0, phase: 'play', komi, handicap,
      taken: { [seats[0]]: 0, [seats[1]]: 0 }, passes: 0, dead: [], marked: [], marks: 0, agreed: [], playedOn: false, history: [],
    };
    return { ...s, history: [keyOf(position(s))] };
  },

  activeSeats: (s) => (s.phase === 'over' ? [] : s.phase === 'play' ? [s.toMove] : s.seats.filter((x) => !s.agreed.includes(x))),

  getLegalMoves(s, seat) {
    if (!go.activeSeats(s).includes(seat)) return [];
    const n = s.board.w;
    const at = (i: number) => ({ x: i % n, y: (i - (i % n)) / n });
    const p = position(s);
    if (s.phase === 'count') return [{ kind: 'agree', marks: s.marks }, { kind: 'resume' }, ...p.chains.map((c): Move => ({ kind: 'mark', ...at(c.stones[0]) }))];
    const moves = openPoints(p, sideOf(s, seat), new Set(s.history)).map((i): Move => ({ kind: 'place', ...at(i) }));
    moves.push({ kind: 'pass' });
    return moves;
  },

  applyMove(s, seat, move): MoveResult<State> {
    const m = move as { kind?: unknown; marks?: unknown; x?: unknown; y?: unknown } | null;
    const no = refuse(s, seat, m);
    if (no) return { ok: false, error: no };
    const n = s.board.w;
    if (m!.kind === 'pass') {
      const passed: State = { ...s, passes: s.passes + 1 };
      const events: GameEvent[] = [{ type: 'passed', seat }];
      if (passed.passes < 2) return turn(passed, seat, events);
      if (s.playedOn) return finish({ ...passed, ply: s.ply + 1 }, events);
      return { ok: true, state: { ...passed, toMove: other(s, seat), ply: s.ply + 1, phase: 'count', dead: [], marked: [], marks: 0, agreed: [] }, events: [...events, { type: 'counting' }] };
    }
    if (m!.kind === 'agree') {
      const state = { ...s, agreed: [...s.agreed, seat] };
      const events: GameEvent[] = [{ type: 'agreed', seat }];
      return state.agreed.length === 2 ? finish(state, events) : { ok: true, state, events };
    }
    // The player who passed first moves, so play carries on in turn.
    if (m!.kind === 'resume') return { ok: true, state: { ...s, phase: 'play', passes: 0, dead: [], marked: [], marks: 0, agreed: [], playedOn: true }, events: [{ type: 'resumed', seat }] };

    const { x, y } = m!;
    if (typeof x !== 'number' || typeof y !== 'number' || !squareGrid.inBounds(s.board, x, y)) return { ok: false, error: 'That point is not on the board.' };
    const i = y * n + x;
    const p = position(s);
    if (m!.kind === 'mark') {
      if (p.chain[i] < 0) return { ok: false, error: 'There is no stone there to mark.' };
      const { stones } = p.chains[p.chain[i]];
      const dead = !s.dead.includes(i);
      const all = dead ? [...s.dead, ...stones].sort((a, b) => a - b) : s.dead.filter((d) => !stones.includes(d));
      return {
        ok: true,
        state: { ...s, dead: all, marks: s.marks + 1, marked: s.marked.includes(stones[0]) ? s.marked : [...s.marked, stones[0]], agreed: [] },
        events: [{ type: 'marked', seat, x, y, at: coord(n, x, y), stones: stones.length, dead }],
      };
    }
    const tried = attempt(p, i, sideOf(s, seat), new Set(s.history));
    if (!tried.ok) return { ok: false, error: WHY[tried.why] };
    const cells = [...s.board.cells];
    cells[i] = seat;
    let taken = 0;
    for (const id of tried.taken) for (const j of p.chains[id].stones) (cells[j] = null), taken++;
    return turn(
      { ...s, board: { ...s.board, cells }, passes: 0, taken: { ...s.taken, [seat]: s.taken[seat] + taken }, history: [...s.history, tried.key] },
      seat,
      [{ type: 'placed', seat, x, y, at: coord(n, x, y), taken }],
    );
  },

  projectView({ history: _h, marked: _m, ...s }) {
    return s.phase === 'play' ? s : { ...s, ...count(s as State) };
  },

  computeBotMove(s, seat, rng, difficulty: BotDifficulty = 'normal') {
    const n = s.board.w;
    const at = (i: number) => ({ x: i % n, y: Math.floor(i / n) });
    const choice = chooseMove({ position: position(s), side: sideOf(s, seat), history: s.history, komi: s.komi, phase: s.phase, passed: s.passes > 0, playedOn: s.playedOn, dead: s.dead, marked: s.marked, ply: s.ply }, rng, difficulty);
    return typeof choice === 'number' ? { kind: 'place', ...at(choice) } : choice.kind === 'mark' ? { kind: 'mark', ...at(choice.at) } : choice.kind === 'agree' ? { kind: 'agree', marks: s.marks } : choice;
  },

  handleAbandon: (s) => s,

  outcome(s) {
    if (s.phase !== 'over') return null;
    const { scores } = count(s);
    const [black, white] = s.seats;
    return { winners: [scores[black] > scores[white] ? black : white], scores };
  },
};

export default go as unknown as Game<Json, Json, Json>;
