// The Shogi board as numbers, for the rules, the bots and the table: where the pieces stand, what is in hand, every legal move, and playing one
// or taking it back. Squares are numbered (y + 2) * 16 + x with 9a at 32, and everything round the board holds EDGE, so no step off it ever
// needs asking about.
import type { State } from './index.ts';
import { BISHOP, GOLD, HELD, KING, KNIGHT, LANCE, PAWN, PROMOTED, ROOK, SECOND, SILVER, WORTH } from './worth.ts';

export { BISHOP, GOLD, KING, KNIGHT, LANCE, PAWN, PROMOTED, ROOK, SECOND, SILVER };

/** 0 is the first player, who starts at the bottom; 1 the second. */
export type Side = 0 | 1;

/** A move in one number: from, to, and whether the piece is promoted. A dropped piece has its kind for `from`, which is never a square. */
export type Ply = number;
export const from = (m: Ply) => m & 255;
export const to = (m: Ply) => (m >> 8) & 255;
export const promotes = (m: Ply) => m >> 16 === 1;
/** The kind that is dropped, or 0. */
export const dropped = (m: Ply) => ((m & 255) < 32 ? m & 255 : 0);

/** A square's name: files 9 to 1 from the first player's left, ranks a to i from the far side. */
const NAMES = Array.from({ length: 256 }, (_, sq) => `${9 - (sq & 15)}${'abcdefghi'[(sq >> 4) - 2]}`);
export const name = (sq: number) => NAMES[sq];
/** The number of a square such as 7g, or -1. */
export const square = (at: unknown): number => (typeof at === 'string' && /^[1-9][a-i]$/.test(at) ? (at.charCodeAt(1) - 95) * 16 + 9 - Number(at[0]) : -1);
/** Every square's number, 9a to 1i, in the order of the state's cells, and back. */
export const SQUARES = Array.from({ length: 81 }, (_, i) => (((i / 9) | 0) + 2) * 16 + (i % 9));
export const cell = (sq: number) => ((sq >> 4) - 2) * 9 + (sq & 15);

export const LETTERS = ' PLNSGBRK';
/** A piece's number from how it is written: `+p` is the second player's promoted pawn. Anything after the letter is its own name. */
export const manOf = (text: string): number => {
  const up = text[0] === '+' ? 1 : 0;
  const letter = text[up];
  return LETTERS.indexOf(letter.toUpperCase()) + up * PROMOTED + (letter > 'Z' ? SECOND : 0);
};
export const writtenMan = (man: number): string => {
  const kind = man & 15;
  const letter = LETTERS[kind > KING ? kind - PROMOTED : kind];
  return (kind > KING ? '+' : '') + (man & SECOND ? letter.toLowerCase() : letter);
};

/** The eight ways round, clockwise from straight ahead for the first player. The opposite of `d` is `d ^ 4`. */
const WAYS = [-16, -15, 1, 17, 16, 15, -1, -17];
const [AHEAD, GOLDEN, SILVERY, SLANT, STRAIGHT] = [0b1, 0b11010111, 0b10101011, 0b10101010, 0b1010101];
const turned = (mask: number) => ((mask << 4) | (mask >> 4)) & 255;
/** For each piece, the ways it goes one step, and the ways it goes as far as it likes, as bits. */
const STEPS = new Uint8Array(64);
const SLIDES = new Uint8Array(64);
for (const [kind, step, slide] of [
  [PAWN, AHEAD, 0], [LANCE, 0, AHEAD], [KNIGHT, 0, 0], [SILVER, SILVERY, 0], [GOLD, GOLDEN, 0], [BISHOP, 0, SLANT], [ROOK, 0, STRAIGHT], [KING, 255, 0],
  [PAWN + PROMOTED, GOLDEN, 0], [LANCE + PROMOTED, GOLDEN, 0], [KNIGHT + PROMOTED, GOLDEN, 0], [SILVER + PROMOTED, GOLDEN, 0],
  [BISHOP + PROMOTED, STRAIGHT, SLANT], [ROOK + PROMOTED, SLANT, STRAIGHT],
]) {
  [STEPS[kind], SLIDES[kind]] = [step, slide];
  [STEPS[kind + SECOND], SLIDES[kind + SECOND]] = [turned(step), turned(slide)];
}
/** The same as lists of steps, to walk through. */
const listed = (masks: Uint8Array) => Array.from(masks, (mask) => WAYS.filter((_, d) => (mask >> d) & 1));
const [STEP_LIST, SLIDE_LIST] = [listed(STEPS), listed(SLIDES)];
const JUMPS = [[-33, -31], [31, 33]];

/** Which way one square lies from another in a straight line, by the difference between them, or -1. */
const WAY = new Int8Array(512).fill(-1);
WAYS.forEach((step, d) => {
  for (let k = 1; k < 9; k++) WAY[step * k + 256] = d;
});

// Two 32-bit numbers for every piece on every square and every count in hand, so that a position has a number of its own. Always the same ones:
// matches keep them.
let seed = 0x51f15e;
const chance = () => {
  seed ^= seed << 13;
  seed ^= seed >>> 17;
  seed ^= seed << 5;
  return seed | 0;
};
const numbers = (n: number) => Int32Array.from({ length: n }, chance);
const [MAN1, MAN2, HAND1, HAND2, [TURN1, TURN2]] = [32 * 256, 32 * 256, 2 * 8 * 32, 2 * 8 * 32, 2].map(numbers);

/** Not a piece of either side. */
const EDGE = 32;
const EDGES = new Uint8Array(256).fill(EDGE);
for (const sq of SQUARES) EDGES[sq] = 0;

/** Whether a piece of this side on this square is where it promotes: the far three ranks. */
export const inZone = (side: Side, sq: number) => (side ? sq >> 4 > 7 : sq >> 4 < 5);
/** Ranks between a square and the far edge, for a side. */
const ahead = (side: Side, sq: number) => (side ? 10 - (sq >> 4) : (sq >> 4) - 2);
/** Ranks a kind needs ahead of it to have any move. */
const NEEDS = [0, 1, 1, 2, 0, 0, 0, 0, 0];

/** What `moves` lists: everything; only what a good player would look at; only taking and promoting. */
export type Which = 'all' | 'wise' | 'loud';

export class Board {
  /** The piece on each square, or 0. */
  readonly at = EDGES.slice();
  side: Side = 0;
  /** Where each side's pieces stand: the first `count` of these. */
  readonly men = [new Uint8Array(40), new Uint8Array(40)];
  readonly count = [0, 0];
  private readonly place = new Uint8Array(256);
  readonly kings = [0, 0];
  /** How many of each kind are in hand: the second player's from 8 on. */
  readonly hand = new Uint8Array(16);
  /** Files that hold a side's own unpromoted pawn, as bits. */
  readonly files = [0, 0];
  key1 = 0;
  key2 = 0;
  /** The bots' sum of what everything is worth: the first player's less the second's. */
  sum = 0;
  private readonly undo: number[] = [];
  /** Whether the player to move is in check: 1 or 0, or -1 until someone asks. */
  private checked = -1;
  /** Squares that answer a check, marked with the number of the asking. */
  private readonly answers = new Uint32Array(256);
  private asking = 0;

  // The bots play thousands of moves here for each one they make, on an engine that runs a line at a time. So nothing below that they use
  // builds a list it doesn't need, or asks a question twice.
  put(sq: number, man: number): void {
    const side = man >> 4;
    const n = this.count[side]++;
    this.at[sq] = man;
    this.men[side][n] = sq;
    this.place[sq] = n;
    if ((man & 15) === KING) this.kings[side] = sq;
    else if ((man & 15) === PAWN) this.files[side] ^= 1 << (sq & 15);
    const i = man * 256 + sq;
    this.key1 ^= MAN1[i];
    this.key2 ^= MAN2[i];
    this.sum += WORTH[i];
    this.checked = -1;
  }
  private lift(sq: number): void {
    const man = this.at[sq];
    const side = man >> 4;
    const men = this.men[side];
    const last = men[--this.count[side]];
    const n = this.place[sq];
    men[n] = last;
    this.place[last] = n;
    this.at[sq] = 0;
    if ((man & 15) === PAWN) this.files[side] ^= 1 << (sq & 15);
    const i = man * 256 + sq;
    this.key1 ^= MAN1[i];
    this.key2 ^= MAN2[i];
    this.sum -= WORTH[i];
  }
  /** Puts `by` more of a kind into a side's hand, or takes them out. */
  hold(side: number, kind: number, by: number): void {
    const i = side * 8 + kind;
    const was = this.hand[i];
    this.hand[i] = was + by;
    this.key1 ^= HAND1[i * 32 + was] ^ HAND1[i * 32 + was + by];
    this.key2 ^= HAND2[i * 32 + was] ^ HAND2[i * 32 + was + by];
    this.sum += side ? -by * HELD[kind] : by * HELD[kind];
  }

  /** The position's own number: every piece on the board and in hand, and whose turn it is. */
  get key(): number {
    const a = this.side ? this.key1 ^ TURN1 : this.key1;
    const b = this.side ? this.key2 ^ TURN2 : this.key2;
    return (a >>> 0) * 0x200000 + (b >>> 11);
  }

  /** Where the first piece of `by` found that could take on `sq` stands, or 0. */
  hitter(sq: number, by: Side): number {
    const { at } = this;
    for (let d = 0; d < 8; d++) {
      const step = WAYS[d];
      let on = sq + step;
      let man = at[on];
      if (man) {
        if (man < EDGE && man >> 4 === by && ((STEPS[man] | SLIDES[man]) >> (d ^ 4)) & 1) return on;
        continue;
      }
      do man = at[(on += step)];
      while (man === 0);
      if (man < EDGE && man >> 4 === by && (SLIDES[man] >> (d ^ 4)) & 1) return on;
    }
    const knight = by * SECOND + KNIGHT;
    const back = by ? -32 : 32;
    return at[sq + back - 1] === knight ? sq + back - 1 : at[sq + back + 1] === knight ? sq + back + 1 : 0;
  }
  /** Whether the piece on `a` could take on `sq`. */
  private sees(a: number, sq: number): boolean {
    const { at } = this;
    const man = at[a];
    if ((man & 15) === KNIGHT) return man & SECOND ? sq === a + 31 || sq === a + 33 : sq === a - 31 || sq === a - 33;
    const d = WAY[sq - a + 256];
    if (d < 0) return false;
    const step = WAYS[d];
    let on = a + step;
    if (on === sq) return (((STEPS[man] | SLIDES[man]) >> d) & 1) === 1;
    if (!((SLIDES[man] >> d) & 1)) return false;
    while (at[on] === 0) on += step;
    return on === sq;
  }
  /** Where the piece stands that attacks the king along the line through the square `a`, which is now empty, or 0. */
  private bared(king: number, a: number, by: Side): number {
    const d = WAY[a - king + 256];
    if (d < 0) return 0;
    const { at } = this;
    const step = WAYS[d];
    let on = king + step;
    while (at[on] === 0) on += step;
    const man = at[on];
    return man < EDGE && man >> 4 === by && (SLIDES[man] >> (d ^ 4)) & 1 ? on : 0;
  }
  /** Whether the player to move is in check. */
  check(): boolean {
    if (this.checked < 0) this.checked = this.hitter(this.kings[this.side], (this.side ^ 1) as Side) ? 1 : 0;
    return this.checked === 1;
  }

  /** Whether a move looks like check: by the piece where it lands, or by one behind where it left. */
  threatens(m: Ply): boolean {
    const [a, b] = [m & 255, (m >> 8) & 255];
    const { at, side } = this;
    const king = this.kings[side ^ 1];
    const man = a < 32 ? a + side * SECOND : m >> 16 ? at[a] + PROMOTED : at[a];
    if ((man & 15) === KNIGHT) {
      if (JUMPS[side][0] === king - b || JUMPS[side][1] === king - b) return true;
    } else {
      const d = WAY[king - b + 256];
      if (d >= 0) {
        const step = WAYS[d];
        let on = b + step;
        if (on === king) {
          if (((STEPS[man] | SLIDES[man]) >> d) & 1) return true;
        } else if ((SLIDES[man] >> d) & 1) {
          while (at[on] === 0 || on === a) on += step;
          if (on === king) return true;
        }
      }
    }
    if (a < 32) return false;
    const d = WAY[a - king + 256];
    if (d < 0) return false;
    const step = WAYS[d];
    let on = king + step;
    while (at[on] === 0 || on === a) on += step;
    return on !== b && at[on] < EDGE && at[on] >> 4 === side && ((SLIDES[at[on]] >> (d ^ 4)) & 1) === 1;
  }

  /** Every move the pieces can make, some of which may leave their own king in check or drop a pawn for mate: `play` answers that. In check,
   * only what could answer it. */
  moves(which: Which = 'all'): Ply[] {
    const { at, side, answers } = this;
    const out: Ply[] = [];
    let n = 0;
    const check = this.check();
    const loud = which === 'loud' && !check;
    const king = this.kings[side];
    const men = this.men[side];
    const own = side * SECOND;
    let asking = 0;
    let between: number[] | null = null;
    if (check) {
      asking = ++this.asking;
      const rival = (side ^ 1) as Side;
      const by = this.hitter(king, rival);
      answers[by] = asking;
      between = [];
      const d = WAY[by - king + 256];
      if (d >= 0) for (let on = king + WAYS[d]; on !== by; on += WAYS[d]) (answers[on] = asking), between.push(on);
    }
    /** One move, and the same with promotion where there is a choice. */
    const go = (a: number, b: number, kind: number) => {
      const m = a | (b << 8);
      if (kind < KING && kind !== GOLD && (inZone(side, a) || inZone(side, b))) {
        out[n++] = m | 0x10000;
        // Only a lance, a knight or a silver is ever better off as it was.
        if (which !== 'all' && (kind === PAWN || kind > GOLD || (kind === LANCE && ahead(side, b) < 2))) return;
        if (ahead(side, b) < NEEDS[kind]) return;
        if (loud && !at[b]) return;
      }
      out[n++] = m;
    };
    for (let k = this.count[side] - 1; k >= 0; k--) {
      const a = men[k];
      const man = at[a];
      const kind = man & 15;
      const mine = kind !== KING && asking;
      const steps = kind === KNIGHT ? JUMPS[side] : STEP_LIST[man];
      for (let i = steps.length - 1; i >= 0; i--) {
        const b = a + steps[i];
        const there = at[b];
        if (there === EDGE || (there && there >> 4 === side) || (mine && answers[b] !== asking)) continue;
        if (loud && !there && (kind >= KING || kind === GOLD || !(inZone(side, a) || inZone(side, b)))) continue;
        go(a, b, kind);
      }
      const slides = SLIDE_LIST[man];
      for (let i = slides.length - 1; i >= 0; i--) {
        const step = slides[i];
        let b = a + step;
        for (; at[b] === 0; b += step) {
          if (mine && answers[b] !== asking) continue;
          if (loud && (kind >= KING || !(inZone(side, a) || inZone(side, b)))) continue;
          go(a, b, kind);
        }
        if (at[b] !== EDGE && at[b] >> 4 !== side && !(mine && answers[b] !== asking)) go(a, b, kind);
      }
    }
    if (loud) return out;
    // Whatever is in hand goes on any empty square, with three exceptions. The third, a pawn that mates, is for `play`.
    const base = side * 8;
    const { hand } = this;
    let free: number[] | null = between;
    for (let kind = PAWN; kind < KING; kind++) {
      if (!hand[base + kind]) continue;
      if (!free) {
        free = [];
        for (let i = 0; i < 81; i++) if (!at[SQUARES[i]]) free.push(SQUARES[i]);
      }
      const needs = NEEDS[kind];
      const files = kind === PAWN ? this.files[side] : 0;
      for (let i = 0; i < free.length; i++) {
        const b = free[i];
        if ((files >> (b & 15)) & 1 || (needs && ahead(side, b) < needs)) continue;
        out[n++] = kind | (b << 8);
      }
    }
    return out;
  }

  /** Plays a move. False when the rules forbid it, because its own king would be in check or a dropped pawn gives mate: it is taken back at once. */
  play(m: Ply): boolean {
    const a = m & 255;
    const b = (m >> 8) & 255;
    const { side, at } = this;
    const rival = (side ^ 1) as Side;
    const king = this.kings[side];
    const theirs = this.kings[rival];
    const was = this.check();
    if (a < 32) {
      this.undo.push(m, 0, this.checked);
      this.hold(side, a, -1);
      this.put(b, a + side * SECOND);
      this.side = rival;
      // A drop bares nobody, so it can only fail to answer a check.
      if (was && this.hitter(king, rival)) {
        this.back();
        return false;
      }
      this.checked = theirs && this.sees(b, theirs) ? 1 : 0;
      if (a === PAWN && this.checked && !this.canMove()) {
        this.back();
        return false;
      }
      return true;
    }
    const man = at[a];
    const taken = at[b];
    this.undo.push(m, taken, this.checked);
    if (taken) {
      this.lift(b);
      this.hold(side, taken & 7, 1);
    }
    this.lift(a);
    this.put(b, m >> 16 ? man + PROMOTED : man);
    this.side = rival;
    // A piece that wasn't guarding the king can only bare it by leaving. Anything stranger is looked at in full.
    if (king && (was || (man & 15) === KING ? this.hitter(this.kings[side], rival) : this.bared(king, a, rival))) {
      this.back();
      return false;
    }
    this.checked = theirs && (this.sees(b, theirs) || this.bared(theirs, a, side)) ? 1 : 0;
    return true;
  }

  /** Takes the last move back. */
  back(): void {
    const { undo } = this;
    const checked = undo.pop()!;
    const taken = undo.pop()!;
    const m = undo.pop()!;
    const a = m & 255;
    const b = (m >> 8) & 255;
    const side = (this.side ^ 1) as Side;
    this.side = side;
    const man = this.at[b];
    this.lift(b);
    if (a < 32) this.hold(side, a, 1);
    else {
      this.put(a, m >> 16 ? man - PROMOTED : man);
      if (taken) {
        this.hold(side, taken & 7, -1);
        this.put(b, taken);
      }
    }
    this.checked = checked;
  }

  /** Passes the turn, for the bots' own thinking: no such move exists in Shogi. Pass again to undo it. */
  pass(): void {
    this.side = (this.side ^ 1) as Side;
    this.checked = -1;
  }

  /** Every legal move. A position can have 593, so it plays through only those that could turn out to be forbidden. */
  legal(): Ply[] {
    const { at } = this;
    const king = this.kings[this.side];
    const sure = (m: Ply) => {
      const a = m & 255;
      if (a < 32) return a !== PAWN || !this.threatens(m);
      return (at[a] & 15) !== KING && WAY[a - king + 256] < 0;
    };
    const check = this.check();
    return this.moves().filter((m) => (!check && sure(m)) || (this.play(m) && (this.back(), true)));
  }
  /** Whether the player to move has any move at all. */
  canMove(): boolean {
    return this.moves().some((m) => this.play(m) && (this.back(), true));
  }

  /** How far a side has come towards winning by entering: whether its king is in the far three ranks, how many of its other pieces are, and the
   * points they make with what is in hand. Rooks and bishops make 5, the rest 1. */
  entered(side: Side): { king: boolean; men: number; points: number } {
    let [men, points] = [0, 0];
    const big = (kind: number) => ((kind & 7) === ROOK || (kind & 7) === BISHOP ? 5 : 1);
    for (let k = 0; k < this.count[side]; k++) {
      const sq = this.men[side][k];
      const kind = this.at[sq] & 15;
      if (kind !== KING && inZone(side, sq)) (men += 1), (points += big(kind));
    }
    for (let kind = PAWN; kind < KING; kind++) points += this.hand[side * 8 + kind] * big(kind);
    return { king: inZone(side, this.kings[side]), men, points };
  }

  /** A move as players write it in English: P-7f, Bx3c+, G4i-5h, P*5e. An equals sign says that a piece could have been promoted and wasn't. */
  written(m: Ply, legal: readonly Ply[] = this.legal()): string {
    const [a, b] = [from(m), to(m)];
    if (dropped(m)) return `${LETTERS[a]}*${name(b)}`;
    const man = this.at[a];
    const twin = legal.some((o) => to(o) === b && !dropped(o) && from(o) !== a && this.at[from(o)] === man);
    const choice = promotes(m) ? '+' : legal.includes(m | 0x10000) ? '=' : '';
    return `${writtenMan(man & 15)}${twin ? name(a) : ''}${this.at[b] ? 'x' : '-'}${name(b)}${choice}`;
  }
}

/** How many points each side needs to win by entering: the first player one more, since there are 54. */
export const ENOUGH = [28, 27];
export const ENTERED = 10;

/** Reads a position as Shogi programs write one down (SFEN). */
export function fromSfen(sfen: string): Board {
  const [rows, turn, hands] = sfen.split(' ');
  const b = new Board();
  rows.split('/').forEach((row, y) => {
    let x = 0;
    for (const [text] of row.matchAll(/\d|\+?[a-zA-Z]/g)) text >= '1' && text <= '9' ? (x += Number(text)) : b.put((y + 2) * 16 + x++, manOf(text));
  });
  for (const [, n, letter] of (hands ?? '-').matchAll(/(\d*)([a-zA-Z])/g)) b.hold(letter > 'Z' ? 1 : 0, LETTERS.indexOf(letter.toUpperCase()), Number(n || 1));
  b.side = turn === 'w' ? 1 : 0;
  return b;
}
export const START = 'lnsgkgsnl/1r5b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL b - 1';

export type Kind = 'pawn' | 'lance' | 'knight' | 'silver' | 'gold' | 'bishop' | 'rook' | 'king';
/** What each kind is called, by its number. */
export const KINDS: Kind[] = ['pawn', 'pawn', 'lance', 'knight', 'silver', 'gold', 'bishop', 'rook', 'king'];
/** What a piece is called, promoted or not. */
export const called = (man: number): string => {
  const kind = man & 15;
  if (kind <= KING) return KINDS[kind];
  return kind === BISHOP + PROMOTED ? 'horse' : kind === ROOK + PROMOTED ? 'dragon' : `promoted ${KINDS[kind - PROMOTED]}`;
};

/** The board as the rules' state, or a player's view of it, has it. */
export function boardOf(s: Pick<State, 'board' | 'hands' | 'ply'>): Board {
  const b = new Board();
  s.board.forEach((man, i) => man && b.put(SQUARES[i], manOf(man)));
  s.hands.forEach((held, side) => held.forEach((man) => b.hold(side, manOf(man) & 7, 1)));
  b.side = s.ply % 2 ? 1 : 0;
  return b;
}
