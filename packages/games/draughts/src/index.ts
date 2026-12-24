// Draughts (public domain): English on 8×8, and international on 10×10 as an option. Rules in ../RULES.md. s0 moves first, which is Black
// in the English game and White in the international one.
import type { BotDifficulty, Game, GameEvent, Json, MoveResult, SeatId } from '@boardgamecommons/core';
import { after, at as squareAt, BOARDS, cellsOf, crowns, jumps, opening, plays, QUIET, walks, xy, type Board, type Cells, type Play, type Rules, type Side } from './board.ts';
import { choosePlay } from './bot.ts';

export type Why = 'repeat' | 'quiet' | 'few';
export type State = {
  rules: Rules;
  /** The man on each dark square, such as `b7`, or `W21` for a crowned one: his colour, and a number he keeps all game. */
  board: (string | null)[];
  /** Who plays Black, then who plays White. */
  sides: SeatId[];
  /** Null once the game is over. */
  toMove: SeatId | null;
  ply: number;
  /** Men taken, in order. */
  taken: string[];
  /** Turns in a row in which only kings moved and nothing was taken. */
  quiet: number;
  /** Turns played since so few were left that the game has a limit, and that limit. A limit of 0 is none. */
  few: { limit: number; turns: number };
  /** How often the position on the board has now come up. */
  seen: number;
  winner: SeatId | null;
  drawn: Why | null;
  /** Every position since a man last moved or was taken: only those can come back. */
  history: string[];
};
export type View = Omit<State, 'history'>;
/** Every square the man stands on, from the one it leaves to the one it stays on, numbered from 1. */
export type Move = { path: number[] };

const sideOf = (s: Pick<State, 'sides'>, seat: SeatId): Side => (seat === s.sides[0] ? 1 : 2);
const other = (s: State, seat: SeatId) => (seat === s.sides[0] ? s.sides[1] : s.sides[0]);
const numbered = ({ path }: Play): Move => ({ path: path.map((i) => i + 1) });
/** The host asks for a player's moves, then applies one, on the same state. A board full of kings takes long enough to read once. */
const read = new WeakMap<State, Play[]>();
function legalOf(s: State): Play[] {
  let legal = read.get(s);
  if (!legal) read.set(s, (legal = plays(BOARDS[s.rules], cellsOf(s.board), sideOf(s, s.toMove!))));
  return legal;
}
const keyOf = (cells: Cells, side: Side) => `${cells.join('')}${side}`;

/** International draughts gives a lone king 16 turns each to be caught by three, and 5 by fewer. */
function fewLeft(cells: Cells): number {
  const [men, kings] = [[0, 0, 0], [0, 0, 0]];
  for (const c of cells) if (c > 2) kings[c - 2]++; else if (c) men[c]++;
  const lone = (side: Side) => {
    const rival = 3 - side;
    if (men[side] || kings[side] !== 1 || !kings[rival]) return 0;
    const against = men[rival] + kings[rival];
    return against === 3 ? 32 : against < 3 ? 10 : 0;
  };
  return lone(1) || lone(2);
}

function refuse(b: Board, cells: Cells, side: Side, path: number[], legal: Play[]): string {
  const [from] = path;
  const man = cells[from];
  if (!man) return 'There is no man on that square.';
  if ((man & 1 ? 1 : 2) !== side) return 'That man belongs to the other player.';
  if (legal[0]?.takes.length) {
    const most = legal[0].takes.length;
    const mine = jumps(b, cells, side, from);
    if (!mine.length) return 'You have to take when you can, and this man has nothing to take.';
    if (b.most && mine[0].takes.length < most) return `You have to take the most you can. Another man takes ${most}.`;
    if (path.length > 1 && legal.some((p) => p.path.length > path.length && path.every((i, k) => p.path[k] === i))) return 'That man has more to take from there. Go on.';
    // Of two ways round that take the same men and end on the same square, the rules list one.
    const [stop, on] = path.slice(-2);
    const [[ax, ay], [bx, by]] = [xy(b.n, stop), xy(b.n, on ?? stop)];
    const over = Math.abs(ax - bx) === 2 && Math.abs(ay - by) === 2 ? squareAt(b.n, (ax + bx) / 2, (ay + by) / 2) : -1;
    if ((!cells[on] || on === from) && legal.some((p) => p.path[0] === from && p.takes.includes(over))) return 'That way round takes the same men. Go by a marked square.';
    return b.most && most > 1 ? `Go by a marked square, and take ${most}.` : 'You have to take when you can. Go by a marked square.';
  }
  const own = walks(b, cells, from);
  if (!own.length) return 'That man has nowhere to go.';
  if (path.length > 1 && man < 3 && (side === 1 ? path[1] < from : path[1] > from)) return 'Men only move forwards.';
  return man > 2 ? (b.flying ? 'A king moves along a clear diagonal.' : 'A king moves one square, along a diagonal.') : 'A man moves one square forwards, along a diagonal.';
}

const draughts: Game<State, Move, View> = {
  id: 'draughts',
  name: 'Draughts',
  minSeats: 2,
  maxSeats: 2,
  options: [
    { id: 'rules', label: 'Rules', kind: 'choice', choices: [{ value: 'english', label: 'English, 8×8' }, { value: 'international', label: 'International, 10×10' }], default: 'english' },
  ],

  setup({ seats, options }) {
    const rules: Rules = options?.rules === 'international' ? 'international' : 'english';
    const b = BOARDS[rules];
    const cells = opening(b);
    const sides = b.first === 1 ? [seats[0], seats[1]] : [seats[1], seats[0]];
    return {
      rules, sides, board: Array.from(cells, (c, i) => (c ? `${c === 1 ? 'b' : 'w'}${i + 1}` : null)), toMove: seats[0], ply: 0, taken: [],
      quiet: 0, few: { limit: 0, turns: 0 }, seen: 1, winner: null, drawn: null, history: [keyOf(cells, b.first)],
    };
  },

  activeSeats: (s) => (s.toMove === null ? [] : [s.toMove]),

  getLegalMoves(s, seat) {
    if (seat !== s.toMove) return [];
    return legalOf(s).map(numbered);
  },

  applyMove(s, seat, move): MoveResult<State> {
    const no = (error: string) => ({ ok: false as const, error });
    if (s.toMove === null) return no('The game is over, so no more moves can be made.');
    if (seat !== s.toMove) return no('It is not your turn yet.');
    const asked = (move as { path?: unknown } | null)?.path;
    if (!Array.isArray(asked) || !asked.length || asked.length > 60 || !asked.every((i) => Number.isInteger(i) && i >= 1 && i <= s.board.length)) return no('Choose a man, then a dark square.');
    const path = (asked as number[]).map((i) => i - 1);
    const b = BOARDS[s.rules];
    const cells = cellsOf(s.board);
    const side = sideOf(s, seat);
    const legal = legalOf(s);
    const play = legal.find((p) => p.path.length === path.length && p.path.every((i, k) => i === path[k]));
    if (!play) return no(refuse(b, cells, side, path, legal));

    const crowned = crowns(b, cells, play);
    const next = after(b, cells, play);
    const board = [...s.board];
    const man = board[path[0]]!;
    board[path[0]] = null;
    const taken = play.takes.map((i) => board[i]!);
    for (const i of play.takes) board[i] = null;
    board[path[path.length - 1]] = crowned ? man.toUpperCase() : man;

    const rival = other(s, seat);
    const theirs: Side = side === 1 ? 2 : 1;
    const still = cells[path[0]] > 2 && !taken.length;
    const quiet = still ? s.quiet + 1 : 0;
    const limit = s.rules === 'international' ? fewLeft(next) : 0;
    const few = { limit, turns: limit && limit === s.few.limit ? s.few.turns + 1 : 0 };
    const key = keyOf(next, theirs);
    const history = still ? [...s.history, key] : [key];
    const seen = history.reduce((n, k) => n + Number(k === key), 0);
    const events: GameEvent[] = [{ type: 'moved', seat, path: numbered(play).path, taken: play.takes.map((i) => i + 1), crowned }];
    const state: State = { ...s, board, toMove: rival, ply: s.ply + 1, taken: [...s.taken, ...taken], quiet, few, seen, history };
    if (!plays(b, next, theirs).length) {
      events.push({ type: 'won', seat, why: next.some((c) => c && (c & 1 ? 1 : 2) === theirs) ? 'blocked' : 'cleared' });
      return { ok: true, state: { ...state, toMove: null, winner: seat }, events };
    }
    const drawn: Why | null = seen >= 3 ? 'repeat' : quiet >= QUIET[s.rules] ? 'quiet' : limit && few.turns >= limit ? 'few' : null;
    if (drawn) events.push({ type: 'drawn', why: drawn });
    return { ok: true, state: drawn ? { ...state, toMove: null, drawn } : state, events };
  },

  projectView: ({ history: _h, ...s }) => s,

  computeBotMove(s, seat, rng, difficulty: BotDifficulty = 'normal') {
    return numbered(choosePlay({ rules: s.rules, cells: cellsOf(s.board), side: sideOf(s, seat), before: s.quiet > 3 ? s.history : [] }, rng, difficulty));
  },

  handleAbandon: (s) => s,

  outcome(s) {
    if (s.toMove !== null) return null;
    const men = (side: string) => s.board.filter((m) => m?.[0].toLowerCase() === side).length;
    return { winners: s.winner ? [s.winner] : [...s.sides], scores: { [s.sides[0]]: men('b'), [s.sides[1]]: men('w') } };
  },
};

export default draughts as unknown as Game<Json, Json, Json>;
