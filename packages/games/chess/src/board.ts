// The chessboard as numbers, for the rules, the bots and the table: where the men stand, every legal move, and playing one or taking it back.
// Squares are numbered y * 16 + x with a8 at 0, so a step off the board always lands on a number with a bit of 0x88 set.
import type { State } from './index.ts';
import { BISHOP, BLACK, EARLY, FIGHT, KING, KNIGHT, LATE, PAWN, QUEEN, ROOK } from './worth.ts';

export { BISHOP, BLACK, KING, KNIGHT, PAWN, QUEEN, ROOK };

/** 0 is White, 1 is Black. */
export type Side = 0 | 1;

/** A move in one number: from, to, what a pawn becomes, and what is special about it. */
export type Ply = number;
export const from = (m: Ply) => m & 127;
export const to = (m: Ply) => (m >> 7) & 127;
export const becomes = (m: Ply) => (m >> 14) & 7;
const DOUBLE = 1 << 17;
const PASSING = 1 << 18;
const CASTLE = 1 << 19;
export const passing = (m: Ply) => (m & PASSING) !== 0;
export const castles = (m: Ply) => (m & CASTLE) !== 0;

export const name = (sq: number) => 'abcdefgh'[sq & 7] + (8 - (sq >> 4));
/** The number of a square such as e4, or -1. */
export const square = (at: unknown): number => (typeof at === 'string' && /^[a-h][1-8]$/.test(at) ? (8 - Number(at[1])) * 16 + at.charCodeAt(0) - 97 : -1);
export const LETTERS = ' PNBRQK';
/** A man's number from his letter, White's in capitals. */
export const manOf = (letter: string) => LETTERS.indexOf(letter.toUpperCase()) + (letter > 'Z' ? BLACK : 0);

const LEAPS = [-33, -31, -18, -14, 14, 18, 31, 33];
const SLANT = [-17, -15, 15, 17];
const STRAIGHT = [-16, -1, 1, 16];
const ROUND = [...SLANT, ...STRAIGHT];
const WAYS: number[][] = [[], [], LEAPS, SLANT, STRAIGHT, ROUND, ROUND];

/** Which kinds, as bits, could reach a square this far away on an empty board, and the step they would take. */
const REACH = new Uint8Array(256);
const STEP = new Int8Array(256);
for (const d of LEAPS) REACH[d + 128] |= 1 << KNIGHT;
for (const [ways, kind] of [[SLANT, BISHOP], [STRAIGHT, ROOK]] as const)
  for (const d of ways)
    for (let k = 1; k < 8; k++) {
      const at = d * k + 128;
      if (at < 0 || at > 255) continue;
      REACH[at] |= (1 << kind) | (1 << QUEEN) | (k === 1 ? 1 << KING : 0);
      STEP[at] = d;
    }

/** The same for each side's pawns, when they take. */
const WHITES = new Uint8Array(256);
const BLACKS = new Uint8Array(256);
for (const d of [15, 17]) (WHITES[128 - d] = 1 << PAWN), (BLACKS[128 + d] = 1 << PAWN);

/** Castling still allowed: 1 and 2 are White's king's and queen's side, 4 and 8 Black's. A move from or to these squares ends it. */
const KEEPS = new Uint8Array(128).fill(15);
for (const [sq, lost] of [['e1', 3], ['h1', 1], ['a1', 2], ['e8', 12], ['h8', 4], ['a8', 8]] as const) KEEPS[square(sq)] = 15 - lost;

// Two 32-bit numbers for every man on every square, so that a position has a number of its own. Always the same ones: matches keep them.
let seed = 0x2f6e2b1;
const chance = () => {
  seed ^= seed << 13;
  seed ^= seed >>> 17;
  seed ^= seed << 5;
  return seed | 0;
};
const numbers = (n: number) => Int32Array.from({ length: n }, chance);
const [MAN1, MAN2] = [new Int32Array(2048), new Int32Array(2048)];
for (let man = PAWN; man <= KING + BLACK; man++)
  if (man <= KING || man > BLACK) for (let sq = 0; sq < 128; sq++) if (!(sq & 0x88)) (MAN1[man * 128 + sq] = chance()), (MAN2[man * 128 + sq] = chance());
const [CASTLE1, CASTLE2, FILE1, FILE2, [TURN1, TURN2]] = [16, 16, 8, 8, 2].map(numbers);

/** Not a man of either side. */
const EDGE = 16;
const EDGES = Uint8Array.from({ length: 128 }, (_, sq) => (sq & 0x88 ? EDGE : 0));

export class Board {
  /** The man on each square, or 0. The numbers that are no square hold EDGE, so a line of empty squares ends there by itself. */
  readonly at = EDGES.slice();
  side: Side = 0;
  castling = 0;
  /** The square a pawn has just passed over, when a pawn stands ready to take it there. -1 otherwise. */
  passed = -1;
  /** Moves by either player since a man was taken or a pawn moved. */
  quiet = 0;
  /** Where each side's men stand: 16 places each, the first `count` of them filled. */
  readonly men = [new Uint8Array(16), new Uint8Array(16)];
  readonly count = [0, 0];
  /** How many there are of each man. */
  readonly of = new Uint8Array(16);
  private readonly place = new Uint8Array(128);
  readonly kings = [0, 0];
  key1 = 0;
  key2 = 0;
  /** The same for the pawns alone. */
  pawns = 0;
  /** The bots' sums, White's less Black's. */
  early = 0;
  late = 0;
  fight = 0;
  private readonly undo: number[] = [];
  /** Whether the player to move is in check: 1 or 0, or -1 until someone asks. */
  private checked = -1;

  // The bots play thousands of moves here for each one they make, on an engine that runs a line at a time. So nothing below that they use
  // builds a list it doesn't need, or asks a question twice.
  put(sq: number, man: number): void {
    const side = man >> 3;
    const n = this.count[side]++;
    this.at[sq] = man;
    this.men[side][n] = sq;
    this.of[man]++;
    this.place[sq] = n;
    if ((man & 7) === KING) this.kings[side] = sq;
    const i = man * 128 + sq;
    this.key1 ^= MAN1[i];
    this.key2 ^= MAN2[i];
    this.early += EARLY[i];
    this.late += LATE[i];
    this.fight += FIGHT[man];
    if ((man & 7) === PAWN) this.pawns ^= MAN1[i];
    this.checked = -1;
  }
  private lift(sq: number): void {
    const man = this.at[sq];
    const side = man >> 3;
    const men = this.men[side];
    const last = men[--this.count[side]];
    this.of[man]--;
    const n = this.place[sq];
    men[n] = last;
    this.place[last] = n;
    this.at[sq] = 0;
    const i = man * 128 + sq;
    this.key1 ^= MAN1[i];
    this.key2 ^= MAN2[i];
    this.early -= EARLY[i];
    this.late -= LATE[i];
    this.fight -= FIGHT[man];
    if ((man & 7) === PAWN) this.pawns ^= MAN1[i];
  }
  private slide(a: number, b: number): void {
    const { at, place } = this;
    const man = at[a];
    const n = place[a];
    at[a] = 0;
    at[b] = man;
    this.men[man >> 3][n] = b;
    place[b] = n;
    if ((man & 7) === KING) this.kings[man >> 3] = b;
    const i = man * 128 + a;
    const j = man * 128 + b;
    this.key1 ^= MAN1[i] ^ MAN1[j];
    if ((man & 7) === PAWN) this.pawns ^= MAN1[i] ^ MAN1[j];
    this.key2 ^= MAN2[i] ^ MAN2[j];
    this.early += EARLY[j] - EARLY[i];
    this.late += LATE[j] - LATE[i];
  }

  /** The position's own number: the men, whose turn it is, castling and taking in passing. */
  get key(): number {
    let a = this.key1 ^ CASTLE1[this.castling];
    let b = this.key2 ^ CASTLE2[this.castling];
    if (this.side) {
      a ^= TURN1;
      b ^= TURN2;
    }
    if (this.passed >= 0) {
      a ^= FILE1[this.passed & 7];
      b ^= FILE2[this.passed & 7];
    }
    return (a >>> 0) * 0x200000 + (b >>> 11);
  }

  /** Whether a man of `by` could take on `sq`. */
  hit(sq: number, by: Side): boolean {
    const men = this.men[by];
    for (let k = this.count[by] - 1; k >= 0; k--) if (this.sees(men[k], sq)) return true;
    return false;
  }
  /** Whether the man on `a` could take on `sq`. */
  private sees(a: number, sq: number): boolean {
    const { at } = this;
    const man = at[a];
    const way = sq - a + 128;
    if (!(((REACH[way] | (man & BLACK ? BLACKS : WHITES)[way]) >> (man & 7)) & 1)) return false;
    const step = STEP[way];
    if (!step) return true;
    let on = a + step;
    while (on !== sq && !at[on]) on += step;
    return on === sq;
  }
  /** Whether the first man past the empty square `a`, looking from `king`, attacks the king: what a man who left `a` was hiding. */
  private bared(king: number, a: number, by: Side): boolean {
    const step = STEP[a - king + 128];
    if (!step) return false;
    const { at } = this;
    let on = king + step;
    while (at[on] === 0) on += step;
    const man = at[on];
    return man !== undefined && man >> 3 === by && this.sees(on, king);
  }
  /** Whether the player to move is in check. */
  check(): boolean {
    if (this.checked < 0) this.checked = this.hit(this.kings[this.side], (this.side ^ 1) as Side) ? 1 : 0;
    return this.checked === 1;
  }

  /** Every move the men can make, some of which may leave their own king in check: `play` answers that. `loud` keeps to taking and to
   * becoming a queen. */
  moves(loud = false): Ply[] {
    const { at, side } = this;
    const out: Ply[] = [];
    let n = 0;
    const { passed } = this;
    const last = this.count[side];
    const men = this.men[side];
    const up = side ? 16 : -16;
    const pawn = (a: number, b: number, flag = 0) => {
      const row = b >> 4;
      const far = row === 0 || row === 7;
      out[n++] = a | (b << 7) | (far ? QUEEN << 14 : flag);
      if (far && !loud) for (let kind = ROOK; kind >= KNIGHT; kind--) out[n++] = a | (b << 7) | (kind << 14);
    };
    for (let k = 0; k < last; k++) {
      const a = men[k];
      const kind = at[a] & 7;
      if (kind === PAWN) {
        for (let d = up - 1; d <= up + 1; d += 2) {
          const b = a + d;
          const man = at[b];
          if (man && man < EDGE && man >> 3 !== side) pawn(a, b);
          else if (b >= 0 && b === passed) pawn(a, b, PASSING);
        }
        const b = a + up;
        if (at[b] || (loud && b >> 4 !== 0 && b >> 4 !== 7)) continue;
        pawn(a, b);
        if (!loud && a >> 4 === (side ? 1 : 6) && !at[b + up]) out[n++] = a | ((b + up) << 7) | DOUBLE;
        continue;
      }
      const ways = WAYS[kind];
      const far = kind !== KNIGHT && kind !== KING;
      for (let i = ways.length - 1; i >= 0; i--) {
        const d = ways[i];
        let b = a + d;
        // Past either end of the board there is no number at all, and that is no 0 either.
        if (loud) {
          if (far) while (at[b] === 0) b += d;
        } else if (far)
          while (at[b] === 0) {
            out[n++] = a | (b << 7);
            b += d;
          }
        else if (at[b] === 0) out[n++] = a | (b << 7);
        const man = at[b];
        if (man && man < EDGE && man >> 3 !== side) out[n++] = a | (b << 7);
      }
      if (kind !== KING || loud) continue;
      const may = side ? this.castling >> 2 : this.castling & 3;
      if (!may || this.check()) continue;
      const rival = (side ^ 1) as Side;
      // The square he crosses may not be attacked. The one he lands on is looked at like any other.
      if (may & 1 && !at[a + 1] && !at[a + 2] && !this.hit(a + 1, rival)) out[n++] = a | ((a + 2) << 7) | CASTLE;
      if (may & 2 && !at[a - 1] && !at[a - 2] && !at[a - 3] && !this.hit(a - 1, rival)) out[n++] = a | ((a - 2) << 7) | CASTLE;
    }
    return out;
  }

  /** Plays a move. False when it would leave its own king in check: it is taken back at once. */
  play(m: Ply): boolean {
    const a = m & 127;
    const b = (m >> 7) & 127;
    const { side, at } = this;
    const kind = at[a] & 7;
    const eaten = m & PASSING ? b + (side ? -16 : 16) : b;
    const taken = at[eaten];
    const was = this.check();
    this.undo.push(m, taken, this.castling, this.passed, this.quiet, this.checked);
    this.quiet = taken || kind === PAWN ? 0 : this.quiet + 1;
    if (taken) this.lift(eaten);
    this.slide(a, b);
    const turns = (m >> 14) & 7;
    if (turns) {
      this.lift(b);
      this.put(b, turns + side * BLACK);
    }
    if (m & CASTLE) {
      if (b > a) this.slide(b + 1, b - 1);
      else this.slide(b - 2, b + 1);
    }
    this.castling &= KEEPS[a] & KEEPS[b];
    this.passed = -1;
    if (m & DOUBLE) {
      const theirs = PAWN + (side ^ 1) * BLACK;
      if ((!((b + 1) & 0x88) && at[b + 1] === theirs) || (!((b - 1) & 0x88) && at[b - 1] === theirs)) this.passed = (a + b) >> 1;
    }
    const rival = (side ^ 1) as Side;
    this.side = rival;
    const king = this.kings[side];
    // A man that wasn't guarding the king can only bare him by leaving. Anything stranger is looked at in full.
    if (was || kind === KING || m & PASSING ? this.hit(king, rival) : this.bared(king, a, rival)) {
      this.back();
      return false;
    }
    const other = this.kings[rival];
    this.checked = (m & (PASSING | CASTLE) ? this.hit(other, side) : this.sees(b, other) || this.bared(other, a, side)) ? 1 : 0;
    return true;
  }

  /** Takes the last move back. */
  back(): void {
    const { undo } = this;
    const checked = undo.pop()!;
    this.quiet = undo.pop()!;
    this.passed = undo.pop()!;
    this.castling = undo.pop()!;
    const taken = undo.pop()!;
    const m = undo.pop()!;
    const a = m & 127;
    const b = (m >> 7) & 127;
    const side = (this.side ^ 1) as Side;
    this.side = side;
    if (m & CASTLE) {
      if (b > a) this.slide(b - 1, b + 1);
      else this.slide(b + 1, b - 2);
    }
    if ((m >> 14) & 7) {
      this.lift(b);
      this.put(b, PAWN + side * BLACK);
    }
    this.slide(b, a);
    if (taken) this.put(m & PASSING ? b + (side ? -16 : 16) : b, taken);
    this.checked = checked;
  }

  /** Passes the turn, for the bots' own thinking: no such move exists in chess. `back` doesn't undo it: pass again, then set `passed`. */
  pass(): void {
    this.side = (this.side ^ 1) as Side;
    this.passed = -1;
    this.checked = -1;
  }

  legal(): Ply[] {
    return this.moves().filter((m) => this.play(m) && (this.back(), true));
  }
  /** Whether the player to move has any move at all. */
  canMove(): boolean {
    return this.moves().some((m) => this.play(m) && (this.back(), true));
  }

  /** Forgets a pawn that could be taken in passing where the king forbids every way of doing it: the rules then call it the same position as
   * one without. */
  settle(): void {
    if (this.passed >= 0 && !this.moves(true).some((m) => passing(m) && this.play(m) && (this.back(), true))) this.passed = -1;
  }

  /** Neither side could ever give mate: bare kings, one knight or bishop, or bishops that all stand on one colour. */
  dead(): boolean {
    let [knights, light, dark] = [0, 0, 0];
    for (const side of [0, 1])
      for (let k = 0; k < this.count[side]; k++) {
        const sq = this.men[side][k];
        const kind = this.at[sq] & 7;
        if (kind === KNIGHT) knights++;
        else if (kind === BISHOP) ((sq >> 4) + sq) & 1 ? dark++ : light++;
        else if (kind !== KING) return false;
      }
    return knights ? knights + light + dark < 2 : !light || !dark;
  }

  /** A move in standard notation, such as Nbd2, exd8=Q+ or O-O-O#. */
  written(m: Ply, legal: readonly Ply[] = this.legal()): string {
    const [a, b] = [from(m), to(m)];
    const kind = this.at[a] & 7;
    const takes = this.at[b] !== 0 || passing(m);
    let text = '';
    if (castles(m)) text = b > a ? 'O-O' : 'O-O-O';
    else if (kind === PAWN) text = `${takes ? `${name(a)[0]}x` : ''}${name(b)}${becomes(m) ? `=${LETTERS[becomes(m)]}` : ''}`;
    else {
      // Say which one, when another of the same kind could go there: by file if that tells them apart, then by rank, then both.
      const twins = legal.filter((o) => to(o) === b && from(o) !== a && (this.at[from(o)] & 7) === kind).map(from);
      const which = !twins.length ? '' : twins.every((t) => (t & 7) !== (a & 7)) ? name(a)[0] : twins.every((t) => t >> 4 !== a >> 4) ? name(a)[1] : name(a);
      text = `${LETTERS[kind]}${which}${takes ? 'x' : ''}${name(b)}`;
    }
    this.play(m);
    if (this.check()) text += this.canMove() ? '+' : '#';
    this.back();
    return text;
  }
}

/** Reads a position in Forsyth-Edwards notation, the usual way to write one down. */
export function fromFen(fen: string): Board {
  const [rows, turn, castling, passed, quiet] = fen.split(' ');
  const b = new Board();
  rows.split('/').forEach((row, y) => {
    let x = 0;
    for (const c of row) c >= '1' && c <= '8' ? (x += Number(c)) : b.put(y * 16 + x++, manOf(c));
  });
  b.side = turn === 'b' ? 1 : 0;
  b.castling = rights(castling);
  b.passed = square(passed);
  b.quiet = Number(quiet ?? 0);
  return b;
}
export const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

/** Castling as it is written, KQkq, to a number and back. */
export const rights = (text: string) => [...'KQkq'].reduce((n, c, i) => n | (text.includes(c) ? 1 << i : 0), 0);
export const written = (castling: number) => [...'KQkq'].filter((_, i) => castling & (1 << i)).join('');

export type Kind = 'pawn' | 'knight' | 'bishop' | 'rook' | 'queen' | 'king';
/** What each kind is called, by its number. */
export const KINDS: Kind[] = ['pawn', 'pawn', 'knight', 'bishop', 'rook', 'queen', 'king'];

/** The board as the rules' state, or a player's view of it, has it. */
export function boardOf(s: Pick<State, 'board' | 'seats' | 'toMove' | 'castling' | 'passing' | 'quiet' | 'ply'>): Board {
  const b = new Board();
  s.board.cells.forEach((man, i) => man && b.put((i >> 3) * 16 + (i & 7), manOf((man as string)[0])));
  b.side = s.ply % 2 ? 1 : 0;
  b.castling = rights(s.castling);
  b.passed = square(s.passing);
  b.quiet = s.quiet;
  return b;
}
