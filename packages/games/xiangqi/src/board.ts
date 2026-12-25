// The board as numbers, for the rules, the bots and the table: where the men stand, every legal move, and playing one or taking it back.
import type { State } from './index.ts';
import { ADVISOR, BLACK, CANNON, CHARIOT, column, EARLY, ELEPHANT, FIGHT, GENERAL, HORSE, LATE, point, row, SOLDIER } from './worth.ts';

export { ADVISOR, BLACK, CANNON, CHARIOT, column, ELEPHANT, GENERAL, HORSE, point, row, SOLDIER };

/** 0 is Red, 1 is Black. */
export type Side = 0 | 1;

/** A move in one number: from, then to. */
export type Ply = number;
export const from = (m: Ply) => m & 255;
export const to = (m: Ply) => m >> 8;

/** A point's name: files `a` to `i` from Red's left, rows 1 to 10 from Red's side. */
export const nameAt = (x: number, y: number) => `${'abcdefghi'[x]}${10 - y}`;
export const name = (at: number) => nameAt(column(at), row(at));
/** The number of a point such as e1, or -1. */
export const pointOf = (at: unknown): number => (typeof at === 'string' && /^[a-i]([1-9]|10)$/.test(at) ? point(at.charCodeAt(0) - 97, 10 - Number(at.slice(1))) : -1);

export type Kind = 'soldier' | 'advisor' | 'elephant' | 'horse' | 'cannon' | 'chariot' | 'general';
/** What each kind is called, by its number. */
export const KINDS: Kind[] = ['soldier', 'soldier', 'advisor', 'elephant', 'horse', 'cannon', 'chariot', 'general'];
/** Its letter when a move is written down. A chariot is R, for rook, because the cannon has C. */
export const LETTERS = ' SAEHCRG';
/** A man's number from his letter, Red's in capitals. */
export const manOf = (letter: string) => LETTERS.indexOf(letter.toUpperCase()) + (letter > 'Z' ? BLACK : 0);

const STRAIGHT = [-16, -1, 1, 16];
const SLANT = [-17, -15, 15, 17];
const POINTS = Array.from({ length: 90 }, (_, i) => point(i % 9, Math.floor(i / 9)));
const onBoard = (at: number) => column(at) >= 0 && column(at) < 9 && row(at) >= 0 && row(at) < 10;
const palace = (at: number, side: number) => column(at) >= 3 && column(at) <= 5 && (side ? row(at) <= 2 : row(at) >= 7);
/** Whether a point is on this side's own half. */
export const home = (at: number, side: number) => (side ? row(at) < 5 : row(at) > 4);

/** Where a general, advisor, elephant or soldier could step on an empty board, at `man * 256 + point`. */
const STEPS: number[][] = Array.from({ length: 16 * 256 }, () => []);
for (const at of POINTS)
  for (const side of [0, 1]) {
    const put = (kind: number, ways: number[], may: (b: number) => boolean) => (STEPS[(kind + side * BLACK) * 256 + at] = ways.map((d) => at + d).filter((b) => onBoard(b) && may(b)));
    put(GENERAL, STRAIGHT, (b) => palace(b, side));
    put(ADVISOR, SLANT, (b) => palace(b, side));
    put(ELEPHANT, SLANT.map((d) => d * 2), (b) => home(b, side));
    put(SOLDIER, home(at, side) ? [side ? 16 : -16] : [side ? 16 : -16, -1, 1], () => true);
  }
/** A horse's jumps from each point, in threes: the point that must be empty beside it, then the two it opens. */
const JUMPS: number[][] = Array.from({ length: 256 }, () => []);
for (const at of POINTS) for (const d of STRAIGHT) if (onBoard(at + d)) JUMPS[at].push(at + d, at + 2 * d + (Math.abs(d) === 1 ? 16 : 1), at + 2 * d - (Math.abs(d) === 1 ? 16 : 1));

/** By how far a point is from a general: 1 when a man coming or going there can open or close an attack on him, 2 when a horse there could
 * give check. */
const FAR = 160;
const NEAR = new Uint8Array(FAR * 2);
for (let k = -9; k < 10; k++) NEAR[FAR + k] = NEAR[FAR + k * 16] = 1;
for (const d of SLANT) NEAR[FAR + d] = 1;
const LEAPS = [-33, -31, -18, -14, 14, 18, 31, 33];
for (const d of LEAPS) NEAR[FAR + d] = 2;
/** From a general: a horse's point, and the point that must be empty for it to reach him. */
const RIDERS = LEAPS.map((d) => [d, d - (Math.abs(d) > 20 ? Math.sign(d) * 16 : d === -18 || d === 14 ? -1 : 1)]);

// Two 32-bit numbers for every man on every point, so that a position has a number of its own. Always the same ones: matches keep them.
let seed = 0x51f15e3;
const chance = () => {
  seed ^= seed << 13;
  seed ^= seed >>> 17;
  seed ^= seed << 5;
  return seed | 0;
};
const [MAN1, MAN2] = [new Int32Array(16 * 256), new Int32Array(16 * 256)];
for (let man = SOLDIER; man <= GENERAL + BLACK; man++) if (man !== BLACK) for (const at of POINTS) (MAN1[man * 256 + at] = chance()), (MAN2[man * 256 + at] = chance());
const [TURN1, TURN2] = [chance(), chance()];

/** Not a man of either side. */
const EDGE = 16;
const EDGES = new Uint8Array(256).fill(EDGE);
for (const at of POINTS) EDGES[at] = 0;

export class Board {
  /** The man on each point, or 0. Everything outside the board holds EDGE, so a line of empty points ends there by itself. */
  readonly at = EDGES.slice();
  side: Side = 0;
  /** Moves by either player since a man was taken. */
  quiet = 0;
  /** Where each side's men stand: 16 places each, the first `count` of them filled. */
  readonly men = [new Uint8Array(16), new Uint8Array(16)];
  readonly count = [0, 0];
  /** How many there are of each man. */
  readonly of = new Uint8Array(16);
  private readonly place = new Uint8Array(256);
  readonly generals = [0, 0];
  key1 = 0;
  key2 = 0;
  /** The bots' sums, Red's less Black's. */
  early = 0;
  late = 0;
  fight = 0;
  private readonly undo: number[] = [];
  /** Whether the player to move is in check: 1 or 0, or -1 until someone asks. */
  private checked = -1;

  // The bots play thousands of moves here for each one they make, on an engine that runs a line at a time. So nothing below that they use
  // builds a list it doesn't need, or asks a question twice.
  put(at: number, man: number): void {
    const side = man >> 3;
    const n = this.count[side]++;
    this.at[at] = man;
    this.men[side][n] = at;
    this.of[man]++;
    this.place[at] = n;
    if ((man & 7) === GENERAL) this.generals[side] = at;
    const i = man * 256 + at;
    this.key1 ^= MAN1[i];
    this.key2 ^= MAN2[i];
    this.early += EARLY[i];
    this.late += LATE[i];
    this.fight += FIGHT[man];
    this.checked = -1;
  }
  private lift(at: number): void {
    const man = this.at[at];
    const side = man >> 3;
    const men = this.men[side];
    const last = men[--this.count[side]];
    const n = this.place[at];
    this.of[man]--;
    men[n] = last;
    this.place[last] = n;
    this.at[at] = 0;
    const i = man * 256 + at;
    this.key1 ^= MAN1[i];
    this.key2 ^= MAN2[i];
    this.early -= EARLY[i];
    this.late -= LATE[i];
    this.fight -= FIGHT[man];
  }
  private slide(a: number, b: number): void {
    const { at, place } = this;
    const man = at[a];
    const n = place[a];
    at[a] = 0;
    at[b] = man;
    this.men[man >> 3][n] = b;
    place[b] = n;
    if ((man & 7) === GENERAL) this.generals[man >> 3] = b;
    const i = man * 256 + a;
    const j = man * 256 + b;
    this.key1 ^= MAN1[i] ^ MAN1[j];
    this.key2 ^= MAN2[i] ^ MAN2[j];
    this.early += EARLY[j] - EARLY[i];
    this.late += LATE[j] - LATE[i];
  }

  /** The position's own number: the men, and whose turn it is. */
  get key(): number {
    return ((this.side ? this.key1 ^ TURN1 : this.key1) >>> 0) * 0x200000 + ((this.side ? this.key2 ^ TURN2 : this.key2) >>> 11);
  }

  /** Whether this side's general could be taken now, or faces the other one with nothing between them. */
  private exposed(side: Side): boolean {
    const { at } = this;
    const king = this.generals[side];
    const foe = side ? 0 : BLACK;
    const [chariot, cannon, soldier, horse] = [CHARIOT + foe, CANNON + foe, SOLDIER + foe, HORSE + foe];
    for (let i = 0; i < 4; i++) {
      const d = STRAIGHT[i];
      let on = king + d;
      while (at[on] === 0) on += d;
      const man = at[on];
      if (man === EDGE) continue;
      if (man === chariot || man === GENERAL + foe) return true;
      // A soldier takes ahead of him and to each side, never behind.
      if (man === soldier && on === king + d && d !== (side ? -16 : 16)) return true;
      if (!this.of[cannon]) continue;
      on += d;
      while (at[on] === 0) on += d;
      if (at[on] === cannon) return true;
    }
    if (this.of[horse]) for (let i = 0; i < 8; i++) if (at[king + RIDERS[i][0]] === horse && !at[king + RIDERS[i][1]]) return true;
    return false;
  }
  /** Whether something of the other side's could take back where `m` lands, for a bot in a hurry: it looks along the lines and at the men beside,
   * and may be wrong about who is pinned. */
  guarded(m: Ply): boolean {
    const { at } = this;
    const [a, z] = [m & 255, m >> 8];
    const foe = this.side ? 0 : BLACK;
    for (let i = 0; i < 4; i++) {
      const d = STRAIGHT[i];
      let on = z + d;
      while (at[on] === 0 || on === a) on += d;
      const man = at[on];
      if (man === EDGE) continue;
      if (man === CHARIOT + foe || (man === GENERAL + foe && on === z + d)) return true;
      if (man === SOLDIER + foe && on === z + d && (d === (this.side ? 16 : -16) || (Math.abs(d) === 1 && !home(on, this.side ^ 1)))) return true;
      if (!this.of[CANNON + foe]) continue;
      on += d;
      while (at[on] === 0 || on === a) on += d;
      if (at[on] === CANNON + foe) return true;
    }
    for (let i = 0; i < 4; i++) if (at[z + SLANT[i]] === ADVISOR + foe && STEPS[(ADVISOR + foe) * 256 + z].length) return true;
    if (this.of[HORSE + foe]) for (let i = 0; i < 8; i++) if (at[z + RIDERS[i][0]] === HORSE + foe && !at[z + RIDERS[i][1]]) return true;
    return false;
  }
  /** Whether the player to move is in check. */
  check(): boolean {
    if (this.checked < 0) this.checked = this.exposed(this.side) ? 1 : 0;
    return this.checked === 1;
  }

  /** Every move the men can make, some of which may leave their own general in check: `play` answers that. `loud` keeps to taking. */
  moves(loud = false): Ply[] {
    const { at, side } = this;
    const out: Ply[] = [];
    let n = 0;
    const men = this.men[side];
    // One of the other side's, by its number.
    const [low, high] = side ? [0, BLACK] : [BLACK, EDGE];
    for (let k = this.count[side] - 1; k >= 0; k--) {
      const a = men[k];
      const kind = at[a] & 7;
      if (kind >= CANNON && kind !== GENERAL) {
        for (let i = 0; i < 4; i++) {
          const d = STRAIGHT[i];
          let b = a + d;
          if (loud) while (at[b] === 0) b += d;
          else
            while (at[b] === 0) {
              out[n++] = a | (b << 8);
              b += d;
            }
          if (kind === CANNON) {
            // It takes over exactly one man, of either side.
            if (at[b] === EDGE) continue;
            b += d;
            while (at[b] === 0) b += d;
          }
          const man = at[b];
          if (man > low && man < high) out[n++] = a | (b << 8);
        }
      } else if (kind === HORSE) {
        const jumps = JUMPS[a];
        for (let i = 0; i < jumps.length; i += 3) {
          if (at[jumps[i]]) continue;
          for (let j = i + 1; j < i + 3; j++) {
            const man = at[jumps[j]];
            if (man === 0 ? !loud : man > low && man < high) out[n++] = a | (jumps[j] << 8);
          }
        }
      } else {
        const steps = STEPS[at[a] * 256 + a];
        for (let i = 0; i < steps.length; i++) {
          const b = steps[i];
          const man = at[b];
          if (man === 0 ? loud : man <= low || man >= high) continue;
          // An elephant can't pass a man standing in the middle of its step.
          if (kind === ELEPHANT && at[(a + b) >> 1]) continue;
          out[n++] = a | (b << 8);
        }
      }
    }
    return out;
  }

  /** Plays a move. False when it would leave its own general in check: it is taken back at once. */
  play(m: Ply): boolean {
    const a = m & 255;
    const b = m >> 8;
    const { side, at } = this;
    const taken = at[b];
    const kind = at[a] & 7;
    const was = this.check();
    this.undo.push(m, taken, this.quiet, this.checked);
    this.quiet = taken ? 0 : this.quiet + 1;
    if (taken) this.lift(b);
    this.slide(a, b);
    const rival = (side ^ 1) as Side;
    this.side = rival;
    const own = FAR - this.generals[side];
    // Most moves are nowhere near a line to either general, so nothing about him can have changed.
    if ((was || kind === GENERAL || NEAR[a + own] === 1 || NEAR[b + own] === 1) && this.exposed(side)) {
      this.back();
      return false;
    }
    const other = FAR - this.generals[rival];
    this.checked = kind === GENERAL || NEAR[a + other] === 1 || NEAR[b + other] === 1 || (kind === HORSE && NEAR[b + other] === 2) ? -1 : 0;
    return true;
  }

  /** Takes the last move back. */
  back(): void {
    const { undo } = this;
    const checked = undo.pop()!;
    this.quiet = undo.pop()!;
    const taken = undo.pop()!;
    const m = undo.pop()!;
    this.side = (this.side ^ 1) as Side;
    this.slide(m >> 8, m & 255);
    if (taken) this.put(m >> 8, taken);
    this.checked = checked;
  }

  /** Passes the turn, for looking at what a side threatens: no such move exists in the game. Pass again to undo it. */
  pass(): void {
    this.side = (this.side ^ 1) as Side;
    this.checked = -1;
  }

  legal(): Ply[] {
    return this.moves().filter((m) => this.play(m) && (this.back(), true));
  }
  /** Whether the player to move has any move at all. */
  canMove(): boolean {
    return this.moves().some((m) => this.play(m) && (this.back(), true));
  }

  /** Neither side has a man left who can cross the river, so nobody can win. */
  dead(): boolean {
    const { of } = this;
    return !this.fight && !of[SOLDIER] && !of[SOLDIER + BLACK];
  }

  /** What the player to move could take that counts as a threat, as `from | to << 8`: a man nobody could take back for, or a chariot by a horse or a
   * cannon. A general's or a soldier's threats never count, nor does one to a soldier still on his own side of the river, nor one between two of
   * a kind that could as well be made the other way. */
  threats(): Ply[] {
    const { at, side } = this;
    const takes = (b: number, a?: number) => this.moves(true).some((m) => m >> 8 === b && (a === undefined || (m & 255) === a) && this.play(m) && (this.back(), true));
    return this.moves(true).filter((m) => {
      const [a, b] = [m & 255, m >> 8];
      const [kind, foe] = [at[a] & 7, at[b] & 7];
      if (kind === GENERAL || kind === SOLDIER || foe === GENERAL || (foe === SOLDIER && home(b, side ^ 1))) return false;
      if (!this.play(m)) return false;
      const back = takes(b);
      this.back();
      if (kind === foe) {
        this.pass();
        const mutual = takes(a, b);
        this.pass();
        if (mutual) return false;
      }
      return !back || (foe === CHARIOT && (kind === HORSE || kind === CANNON));
    });
  }

  /** A move as the World Xiangqi Federation writes it, such as C2=5: the man, his file, the way he goes, and how far, or the file he lands on.
   * Each player counts files from their own right. */
  written(m: Ply): string {
    const [a, b] = [from(m), to(m)];
    const man = this.at[a];
    const kind = man & 7;
    const side = man >> 3;
    const file = (at: number) => (side ? column(at) + 1 : 9 - column(at));
    const on = (at: number) => (side ? row(at) : 9 - row(at));
    const ahead = on(b) - on(a);
    const goes = ahead > 0 ? '+' : ahead < 0 ? '-' : '=';
    const far = ahead === 0 || kind === HORSE || kind === ELEPHANT || kind === ADVISOR ? file(b) : Math.abs(ahead);
    // Two of a kind on one file are told apart as front (+) and rear (-). An advisor or an elephant needs none: only one could go that way.
    const twins = (at: number) => [...this.men[side].subarray(0, this.count[side])].filter((o) => this.at[o] === man && column(o) === column(at)).sort((p, q) => on(q) - on(p));
    const same = twins(a);
    if (same.length < 2 || kind === ADVISOR || kind === ELEPHANT) return `${LETTERS[kind]}${file(a)}${goes}${far}`;
    // Three soldiers on a file, or two files of them, are counted from the front, and their file is said.
    const pairs = kind === SOLDIER && [...this.men[side].subarray(0, this.count[side])].some((o) => this.at[o] === man && column(o) !== column(a) && twins(o).length > 1);
    return same.length > 2 || pairs ? `${same.indexOf(a) + 1}${file(a)}${goes}${far}` : `${same[0] === a ? '+' : '-'}${LETTERS[kind]}${goes}${far}`;
  }
}

/** Reads a position in Forsyth-Edwards notation, in any of the letters programs use for it. */
export function fromFen(fen: string): Board {
  const [rows, turn] = fen.split(' ');
  const b = new Board();
  const usual = (c: string) => ({ k: 'g', b: 'e', n: 'h', p: 's' })[c.toLowerCase()] ?? c.toLowerCase();
  rows.split('/').forEach((line, y) => {
    let x = 0;
    for (const c of line) c >= '1' && c <= '9' ? (x += Number(c)) : b.put(point(x++, y), manOf(c > 'Z' ? usual(c) : usual(c).toUpperCase()));
  });
  b.side = turn === 'b' ? 1 : 0;
  return b;
}
export const START = 'rheagaehr/9/1c5c1/s1s1s1s1s/9/9/S1S1S1S1S/1C5C1/9/RHEAGAEHR w';

/** The board as the rules' state, or a player's view of it, has it. */
export function boardOf(s: Pick<State, 'board' | 'quiet' | 'ply'>): Board {
  const b = new Board();
  s.board.cells.forEach((man, i) => man && b.put(point(i % 9, Math.floor(i / 9)), manOf((man as string)[0])));
  b.side = s.ply % 2 ? 1 : 0;
  b.quiet = s.quiet;
  return b;
}
