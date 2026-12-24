// The chessboard as numbers, for the rules, the bots and the table: where the men stand, every legal move, and playing one or taking it back.
// Squares are numbered y * 16 + x with a8 at 0, so a step off the board always lands on a number with a bit of 0x88 set.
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

export class Board {
  /** The man on each square, or 0. */
  readonly at = new Uint8Array(128);
  side: Side = 0;
  castling = 0;
  /** The square a pawn has just passed over, when a pawn stands ready to take it there. -1 otherwise. */
  passed = -1;
  /** Moves by either player since a man was taken or a pawn moved. */
  quiet = 0;
  /** Where each side's men stand: 16 places each, the first `count` of them filled. */
  readonly men = [new Uint8Array(16), new Uint8Array(16)];
  readonly count = [0, 0];
  private readonly place = new Uint8Array(128);
  readonly kings = [0, 0];
  key1 = 0;
  key2 = 0;
  /** The bots' sums, White's less Black's. */
  early = 0;
  late = 0;
  fight = 0;
  private readonly undo: number[] = [];

  put(sq: number, man: number): void {
    const side = man >> 3;
    const n = this.count[side]++;
    this.at[sq] = man;
    this.men[side][n] = sq;
    this.place[sq] = n;
    if ((man & 7) === KING) this.kings[side] = sq;
    this.sum(man * 128 + sq, 1, man);
  }
  private lift(sq: number): void {
    const man = this.at[sq];
    const side = man >> 3;
    const last = this.men[side][--this.count[side]];
    this.men[side][this.place[sq]] = last;
    this.place[last] = this.place[sq];
    this.at[sq] = 0;
    this.sum(man * 128 + sq, -1, man);
  }
  private sum(i: number, by: 1 | -1, man: number): void {
    this.key1 ^= MAN1[i];
    this.key2 ^= MAN2[i];
    this.early += by * EARLY[i];
    this.late += by * LATE[i];
    this.fight += by * FIGHT[man];
  }
  private slide(a: number, b: number): void {
    const man = this.at[a];
    const [i, j] = [man * 128 + a, man * 128 + b];
    const n = this.place[a];
    this.at[a] = 0;
    this.at[b] = man;
    this.men[man >> 3][n] = b;
    this.place[b] = n;
    if ((man & 7) === KING) this.kings[man >> 3] = b;
    this.key1 ^= MAN1[i] ^ MAN1[j];
    this.key2 ^= MAN2[i] ^ MAN2[j];
    this.early += EARLY[j] - EARLY[i];
    this.late += LATE[j] - LATE[i];
  }

  /** The position's own number: the men, whose turn it is, castling and taking in passing. */
  get key(): number {
    let [a, b] = [this.key1 ^ CASTLE1[this.castling], this.key2 ^ CASTLE2[this.castling]];
    if (this.side) (a ^= TURN1), (b ^= TURN2);
    if (this.passed >= 0) (a ^= FILE1[this.passed & 7]), (b ^= FILE2[this.passed & 7]);
    return (a >>> 0) * 0x200000 + (b >>> 11);
  }

  /** Whether a man of `by` could take on `sq`. */
  hit(sq: number, by: Side): boolean {
    const { at } = this;
    const men = this.men[by];
    for (let k = this.count[by] - 1; k >= 0; k--) {
      const a = men[k];
      const kind = at[a] & 7;
      const way = sq - a;
      if (kind === PAWN) {
        if (by ? way === 15 || way === 17 : way === -15 || way === -17) return true;
        continue;
      }
      if (!(REACH[way + 128] & (1 << kind))) continue;
      if (kind === KNIGHT || kind === KING) return true;
      const step = STEP[way + 128];
      let on = a + step;
      while (on !== sq && !at[on]) on += step;
      if (on === sq) return true;
    }
    return false;
  }
  /** Whether `side`'s king is attacked. */
  check(side: Side = this.side): boolean {
    return this.hit(this.kings[side], (side ^ 1) as Side);
  }

  /** Every move the men can make, some of which may leave their own king in check: `play` answers that. `loud` keeps to taking and to
   * becoming a queen. */
  moves(loud = false): Ply[] {
    const { at, side } = this;
    const out: Ply[] = [];
    const men = this.men[side];
    const up = side ? 16 : -16;
    const pawn = (a: number, b: number, flag = 0) => {
      const row = b >> 4;
      if (row !== 0 && row !== 7) return void out.push(a | (b << 7) | flag);
      out.push(a | (b << 7) | (QUEEN << 14));
      if (!loud) for (let kind = ROOK; kind >= KNIGHT; kind--) out.push(a | (b << 7) | (kind << 14));
    };
    for (let k = 0; k < this.count[side]; k++) {
      const a = men[k];
      const kind = at[a] & 7;
      if (kind === PAWN) {
        for (let d = up - 1; d <= up + 1; d += 2) {
          const b = a + d;
          if (b & 0x88) continue;
          if (at[b] ? at[b] >> 3 !== side : false) pawn(a, b);
          else if (b === this.passed) pawn(a, b, PASSING);
        }
        const b = a + up;
        if (at[b] || (loud && b >> 4 !== 0 && b >> 4 !== 7)) continue;
        pawn(a, b);
        if (!loud && a >> 4 === (side ? 1 : 6) && !at[b + up]) out.push(a | ((b + up) << 7) | DOUBLE);
        continue;
      }
      const ways = WAYS[kind];
      const far = kind !== KNIGHT && kind !== KING;
      for (let i = 0; i < ways.length; i++) {
        const d = ways[i];
        for (let b = a + d; !(b & 0x88); b += d) {
          const man = at[b];
          if (man) {
            if (man >> 3 !== side) out.push(a | (b << 7));
            break;
          }
          if (!loud) out.push(a | (b << 7));
          if (!far) break;
        }
      }
      if (kind !== KING || loud) continue;
      const may = side ? this.castling >> 2 : this.castling & 3;
      if (!may || this.check()) continue;
      const rival = (side ^ 1) as Side;
      // The square he crosses may not be attacked. The one he lands on is looked at like any other.
      if (may & 1 && !at[a + 1] && !at[a + 2] && !this.hit(a + 1, rival)) out.push(a | ((a + 2) << 7) | CASTLE);
      if (may & 2 && !at[a - 1] && !at[a - 2] && !at[a - 3] && !this.hit(a - 1, rival)) out.push(a | ((a - 2) << 7) | CASTLE);
    }
    return out;
  }

  /** Plays a move. False when it would leave its own king in check: it is taken back at once. */
  play(m: Ply): boolean {
    const [a, b] = [m & 127, (m >> 7) & 127];
    const { side, at } = this;
    const eaten = m & PASSING ? b + (side ? -16 : 16) : b;
    const taken = at[eaten];
    this.undo.push(m, taken, this.castling, this.passed, this.quiet);
    this.quiet = taken || (at[a] & 7) === PAWN ? 0 : this.quiet + 1;
    if (taken) this.lift(eaten);
    this.slide(a, b);
    const turns = (m >> 14) & 7;
    if (turns) (this.lift(b), this.put(b, turns + side * BLACK));
    if (m & CASTLE) b > a ? this.slide(b + 1, b - 1) : this.slide(b - 2, b + 1);
    this.castling &= KEEPS[a] & KEEPS[b];
    this.passed = -1;
    if (m & DOUBLE) {
      const theirs = PAWN + (side ^ 1) * BLACK;
      if ((!((b + 1) & 0x88) && at[b + 1] === theirs) || (!((b - 1) & 0x88) && at[b - 1] === theirs)) this.passed = (a + b) >> 1;
    }
    this.side = (side ^ 1) as Side;
    if (!this.check(side)) return true;
    this.back();
    return false;
  }

  /** Takes the last move back. */
  back(): void {
    const { undo } = this;
    this.quiet = undo.pop()!;
    this.passed = undo.pop()!;
    this.castling = undo.pop()!;
    const taken = undo.pop()!;
    const m = undo.pop()!;
    const [a, b] = [m & 127, (m >> 7) & 127];
    this.side = (this.side ^ 1) as Side;
    const { side } = this;
    if (m & CASTLE) b > a ? this.slide(b - 1, b + 1) : this.slide(b + 1, b - 2);
    if ((m >> 14) & 7) (this.lift(b), this.put(b, PAWN + side * BLACK));
    this.slide(b, a);
    if (taken) this.put(m & PASSING ? b + (side ? -16 : 16) : b, taken);
  }

  /** Passes the turn, for the bots' own thinking: no such move exists in chess. `back` doesn't undo it: pass again, then set `passed`. */
  pass(): void {
    this.side = (this.side ^ 1) as Side;
    this.passed = -1;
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
