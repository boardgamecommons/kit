// Shogi (public domain), or Japanese chess: what is taken changes sides and can be dropped back on the board. Repetition, perpetual check, winning
// by entering and the 500-move draw are here too. Rules in ../RULES.md. s0 plays first.
import type { BotDifficulty, Game, GameEvent, Json, MoveResult, SeatId } from '@boardgamecommons/core';
import { Board, boardOf, called, cell, dropped, ENOUGH, ENTERED, from, inZone, KINDS, KING, KNIGHT, manOf, name, PAWN, promotes, PROMOTED, square, to, type Kind, type Ply, type Side } from './board.ts';
import { choose } from './bot.ts';

export type { Kind } from './board.ts';
export type Held = Exclude<Kind, 'king'>;
export type Signs = 'characters' | 'simple';
/** How a game ended. */
export type Ending = 'checkmate' | 'resigned' | 'stuck' | 'entered' | 'perpetual' | 'repetition' | 'long';

export type State = {
  /** What the pieces are marked with. */
  signs: Signs;
  /** Each square holds a piece or null, from 9a along each rank to 1i. A piece is its letter, capitals for the first player and `+` before it once
   * promoted, then the square it started on, such as `+P7g`: that name is its own for the whole game, whoever has it. */
  board: (string | null)[];
  /** What each player has in hand, in the order it was taken. */
  hands: [string[], string[]];
  /** The first player, then the second. */
  seats: SeatId[];
  /** Null once the game is over. */
  toMove: SeatId | null;
  ply: number;
  /** The number of every position so far. */
  positions: number[];
  /** Whether each of those was check, as 0s and 1s. */
  checks: string;
  end: { how: Ending; winner: SeatId | null } | null;
};
export type Move =
  | { kind: 'move'; from: string; to: string; promote?: true }
  | { kind: 'drop'; man: Held; to: string }
  | { kind: 'enter' }
  | { kind: 'resign' };
/** What everyone sees. `check` is whether the player to move is in check, and `seen` how often this position has come up. */
export type View = Omit<State, 'positions' | 'checks'> & { check: boolean; seen: number };

/** The same position this many times ends the game. */
const REPEATS = 4;
/** So does this many moves. */
export const LONGEST = 500;

const asMove = (m: Ply): Move =>
  dropped(m) ? { kind: 'drop', man: KINDS[from(m)] as Held, to: name(to(m)) } : { kind: 'move', from: name(from(m)), to: name(to(m)), ...(promotes(m) ? { promote: true } : {}) };
const times = (positions: readonly number[], key: number) => positions.reduce((n, k) => n + Number(k === key), 0);

/** Whether the player to move has won by entering. */
export function mayEnter(b: Board): boolean {
  if (!inZone(b.side, b.kings[b.side]) || b.check()) return false;
  const { men, points } = b.entered(b.side);
  return men >= ENTERED && points >= ENOUGH[b.side];
}
function whyNotEnter(b: Board): string {
  const { king, men, points } = b.entered(b.side);
  if (!king) return 'Your king has to be in the far three ranks first.';
  if (men < ENTERED) return `You need ${ENTERED} other pieces in the far three ranks, and have ${men}.`;
  if (points < ENOUGH[b.side]) return `You need ${ENOUGH[b.side]} points, and have ${points}.`;
  return 'You can’t while your king is in check.';
}

/** How a repetition ends: a draw, unless one player gave check with every move of it, who then loses. */
function repeated(s: State, key: number, checks: string): { how: Ending; side: Side | null } {
  const last = s.positions.length;
  const first = s.positions.indexOf(key);
  const all = (start: number) => {
    for (let i = start; i > first; i -= 2) if (checks[i] !== '1') return false;
    return true;
  };
  // Side `last % 2` is to move now.
  const mover = (last % 2) as Side;
  if (all(last)) return { how: 'perpetual', side: mover };
  if (all(last - 1)) return { how: 'perpetual', side: (mover ^ 1) as Side };
  return { how: 'repetition', side: null };
}

/** Why a piece can't go there, in words that help. */
function why(b: Board, a: number, z: number): string {
  if (a < 0 || z < 0) return 'That square is not on the board.';
  const man = b.at[a];
  if (!man) return 'There is nothing on that square to move.';
  if (man >> 4 !== b.side) return 'That is the other player’s piece.';
  if (a === z) return b.check() ? 'You are in check, and moving that piece doesn’t help.' : b.moves().some((m) => from(m) === a) ? 'Moving that piece would leave your king in check.' : 'That piece has nowhere to go yet.';
  if (b.at[z] && b.at[z] >> 4 === b.side) return 'Your own piece stands there.';
  if (b.check()) return 'Your king would still be in check.';
  if (b.moves().some((m) => from(m) === a && to(m) === z)) return 'That would leave your king in check.';
  return `A ${called(man)} can’t go there.`;
}
function whyNotDrop(b: Board, kind: number, z: number): string {
  if (z < 0) return 'That square is not on the board.';
  const word = KINDS[kind];
  if (!b.hand[b.side * 8 + kind]) return `You have no ${word} in hand.`;
  if (b.at[z]) return 'A piece from your hand needs an empty square.';
  if (kind === PAWN && (b.files[b.side] >> (z & 15)) & 1) return 'You already have a pawn on that file. Promoted ones don’t count.';
  const ranks = b.side ? 10 - (z >> 4) : (z >> 4) - 2;
  if (kind <= KNIGHT && ranks < (kind === KNIGHT ? 2 : 1)) return `A ${word} dropped there could never move.`;
  if (b.check()) return 'Your king would still be in check.';
  return 'A pawn may not be dropped to give checkmate.';
}

const shogi: Game<State, Move, View> = {
  id: 'shogi',
  name: 'Shogi',
  minSeats: 2,
  maxSeats: 2,
  options: [
    { id: 'signs', label: 'Pieces', kind: 'choice', choices: [{ value: 'characters', label: 'Japanese characters' }, { value: 'simple', label: 'Letters and arrows' }], default: 'characters' },
  ],

  setup({ seats, options }) {
    const board: (string | null)[] = Array(81).fill(null);
    const put = (letter: string, x: number, y: number) => (board[y * 9 + x] = `${letter}${9 - x}${'abcdefghi'[y]}`);
    'lnsgkgsnl'.split('').forEach((letter, x) => (put(letter, x, 0), put('p', x, 2), put('P', x, 6), put(letter.toUpperCase(), x, 8)));
    (put('r', 1, 1), put('b', 7, 1), put('B', 1, 7), put('R', 7, 7));
    const s: State = {
      signs: options?.signs === 'simple' ? 'simple' : 'characters', board, hands: [[], []], seats: [seats[0], seats[1]], toMove: seats[0], ply: 0, positions: [], checks: '0', end: null,
    };
    return { ...s, positions: [boardOf(s).key] };
  },

  activeSeats: (s) => (s.toMove === null ? [] : [s.toMove]),

  getLegalMoves(s, seat) {
    if (seat !== s.toMove) return [];
    const b = boardOf(s);
    return [...b.legal().map(asMove), ...(mayEnter(b) ? [{ kind: 'enter' as const }] : []), { kind: 'resign' }];
  },

  applyMove(s, seat, move): MoveResult<State> {
    const no = (error: string) => ({ ok: false as const, error });
    if (s.toMove === null) return no('The game is over, so no more moves can be made.');
    if (seat !== s.toMove) return no('It is not your turn yet.');
    const m = move as { kind?: unknown; from?: unknown; to?: unknown; promote?: unknown; man?: unknown } | null;
    if (m === null || typeof m !== 'object' || Array.isArray(m)) return no('Move or drop one of your pieces.');
    const b = boardOf(s);
    const { side } = b;
    const rival = s.seats[side ^ 1];
    const over = (how: Ending, winner: SeatId | null, events: GameEvent[]): MoveResult<State> => ({
      ok: true, state: { ...s, toMove: null, end: { how, winner } }, events: [...events, { type: 'ended', how, winner }],
    });
    if (m.kind === 'resign') return over('resigned', rival, [{ type: 'resigned', seat }]);
    if (m.kind === 'enter') return mayEnter(b) ? over('entered', seat, [{ type: 'entered', seat, points: b.entered(side).points }]) : no(whyNotEnter(b));

    const z = square(m.to);
    const board = [...s.board];
    const hands: State['hands'] = [[...s.hands[0]], [...s.hands[1]]];
    let ply: Ply;
    let event: GameEvent;
    const legal = b.legal();
    if (m.kind === 'drop') {
      const kind = (KINDS as unknown[]).lastIndexOf(m.man);
      if (kind < PAWN || kind >= KING) return no('Choose a piece you have in hand.');
      ply = kind | (z << 8);
      if (z < 0 || !legal.includes(ply)) return no(whyNotDrop(b, kind, z));
      const at = hands[side].findLastIndex((man) => (manOf(man) & 7) === kind);
      board[cell(z)] = hands[side].splice(at, 1)[0];
      event = { type: 'dropped', seat, man: KINDS[kind], to: name(z), text: b.written(ply, legal) };
    } else if (m.kind === 'move') {
      const a = square(m.from);
      const plain = a | (z << 8);
      const turned = plain | 0x10000;
      const [may, can] = [legal.includes(plain), legal.includes(turned)];
      if (a < 0 || z < 0 || !(may || can)) return no(why(b, a, z));
      if (m.promote !== undefined && m.promote !== true) return no('Say whether the piece is promoted.');
      if (m.promote && !can) return no('That piece can’t be promoted by this move.');
      if (!m.promote && !may) return no('It could never move again from there, so it has to be promoted.');
      ply = m.promote ? turned : plain;
      const [man, taken] = [board[cell(a)]!, board[cell(z)]];
      board[cell(a)] = null;
      board[cell(z)] = m.promote ? `+${man}` : man;
      // It comes back as it was before it was promoted, on the other side.
      if (taken) {
        const plainly = taken.replace('+', '');
        hands[side].push((side ? plainly[0].toLowerCase() : plainly[0].toUpperCase()) + plainly.slice(1));
      }
      event = {
        type: 'moved', seat, man: called(b.at[a]), from: name(a), to: name(z), text: b.written(ply, legal),
        ...(taken ? { taken: called(b.at[z]) } : {}),
        ...(m.promote ? { promoted: called(b.at[a] + PROMOTED) } : {}),
      };
    } else return no('Move or drop one of your pieces.');

    b.play(ply);
    const check = b.check();
    const { key } = b;
    const checks = s.checks + (check ? '1' : '0');
    const positions = [...s.positions, key];
    const state: State = { ...s, board, hands, toMove: rival, ply: s.ply + 1, positions, checks };
    const events: GameEvent[] = [{ ...event, ...(check ? { check: true } : {}) }];
    let end: State['end'] = null;
    if (!b.canMove()) end = { how: check ? 'checkmate' : 'stuck', winner: seat };
    else if (times(positions, key) >= REPEATS) {
      const { how, side: won } = repeated(s, key, checks);
      end = { how, winner: won === null ? null : s.seats[won] };
    } else if (state.ply >= LONGEST && !check) end = { how: 'long', winner: null };
    if (end) return { ok: true, state: { ...state, toMove: null, end }, events: [...events, { type: 'ended', ...end }] };
    return { ok: true, state, events };
  },

  projectView({ positions, checks: _c, ...s }) {
    return { ...s, check: boardOf(s).check(), seen: times(positions, positions[positions.length - 1]) };
  },

  computeBotMove(s, seat, rng, difficulty: BotDifficulty = 'normal') {
    const b = boardOf(s);
    if (mayEnter(b)) return { kind: 'enter' };
    const past = s.positions.map((key, i) => ({ key, check: s.checks[i] === '1' }));
    return asMove(choose(b, b.legal(), past, rng, difficulty));
  },

  handleAbandon: (s) => s,

  outcome(s) {
    if (!s.end) return null;
    return { winners: s.end.winner === null ? [...s.seats] : [s.end.winner] };
  },
};

export default shogi as unknown as Game<Json, Json, Json>;
