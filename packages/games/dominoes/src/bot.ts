// The Dominoes bots. They are handed what their seat may see and nothing else: this file never touches the rules' state. What a player could not
// play is a fact everyone saw, so a bot may use it too.
// easy: often plays any tile that fits. normal: gets rid of heavy tiles and doubles, keeps numbers it can go on with, and takes points in Fives.
// hard: deals the unseen tiles out many ways that fit what everyone has shown, plays each choice on, and takes the one that scores best.
import type { BotDifficulty, Rng } from '@boardgamecommons/core';
import { dominoes } from '@boardgamecommons/tabletop';
import type { Move, View } from './index.ts';
import { KEPT, scoreEnds, toFive } from './score.ts';

// A tile is its place in the double nine set, which begins with the double six set, so one table of numbers does for both.
const TILES = dominoes.set(9);
const NUMBER = new Map(TILES.map((t, i) => [t, i]));
const HIGH = TILES.map((t) => dominoes.numbers(t)[0]);
const LOW = TILES.map((t) => dominoes.numbers(t)[1]);
const PIPS = TILES.map((_, i) => HIGH[i] + LOW[i]);

/** A hand being played on, with every tile dealt somewhere. Seats and sides are numbers. */
type Table = {
  hands: number[][];
  yard: number[];
  /** How many of the yard may still be drawn. */
  left: number;
  /** The open ends, or -1 before the first tile, and what each adds to the total. */
  ends: [number, number];
  open: [number, number];
  turn: number;
  side: number[];
  fives: boolean;
  /** Points made since the bot began to think, by side, and how many each still needed. */
  made: number[];
  need: number[];
};

/** How good it looks to play `tile` so that `far` and `other` are the ends: heavy tiles and doubles go early, and an end this hand can go on from
 * is worth keeping. `mine` still holds the tile. */
function sense(mine: readonly number[], tile: number, far: number, other: number, points: number): number {
  let n = PIPS[tile] + (HIGH[tile] === LOW[tile] ? 5 : 0) + points * 2;
  for (const t of mine) {
    if (t === tile) continue;
    if (HIGH[t] === far || LOW[t] === far || HIGH[t] === other || LOW[t] === other) n += 2;
  }
  return n;
}

/** What the ends add up to in Fives once `tile` has joined end `e`, or nothing in the other games. */
function pointsFor(t: Pick<Table, 'fives' | 'open' | 'ends'>, tile: number, e: 0 | 1, far: number): number {
  if (!t.fives) return 0;
  if (t.ends[0] < 0) return scoreEnds(PIPS[tile]);
  return scoreEnds(t.open[1 - e] + (HIGH[tile] === LOW[tile] ? 2 : 1) * far);
}

const ONE = [0] as const;
const BOTH = [0, 1] as const;
const farOf = (tile: number, near: number) => (HIGH[tile] === near ? LOW[tile] : HIGH[tile]);

/** Puts a tile down, and says whether that ends the match or the hand. */
function put(t: Table, tile: number, e: 0 | 1): boolean {
  const mine = t.hands[t.turn];
  mine.splice(mine.indexOf(tile), 1);
  const double = HIGH[tile] === LOW[tile];
  const side = t.side[t.turn];
  if (t.ends[0] < 0) {
    t.made[side] += pointsFor(t, tile, 0, 0);
    t.ends = [HIGH[tile], LOW[tile]];
    // What each end adds once the other has a neighbour: until then the lone tile counts its pips, as `pointsFor` says.
    t.open = double ? [HIGH[tile] * 2, HIGH[tile] * 2] : [HIGH[tile], LOW[tile]];
  } else {
    const far = farOf(tile, t.ends[e]);
    t.made[side] += pointsFor(t, tile, e, far);
    t.ends[e] = far;
    t.open[e] = double ? far * 2 : far;
  }
  return t.made[side] >= t.need[side] || !mine.length;
}

/** Ends the hand: adds what it is worth to the winner. `out` is the seat that played its last tile, or -1 when nobody can go on. */
function count(t: Table, out: number): void {
  const pips = t.made.map(() => 0);
  t.hands.forEach((h, s) => { for (const tile of h) pips[t.side[s]] += PIPS[tile]; });
  let won = out < 0 ? 0 : t.side[out];
  if (out < 0) {
    for (let s = 1; s < pips.length; s++) if (pips[s] < pips[won]) won = s;
    if (pips.filter((n) => n === pips[won]).length > 1) return;
  }
  let points = pips.reduce((a, b) => a + b, 0) - pips[won] * (out < 0 ? 2 : 1);
  if (t.fives) points = toFive(points);
  t.made[won] += points;
}

/** Plays the hand out from the next player's turn, everyone by `sense`. Returns how many tiles it looked at. */
function playOut(t: Table): number {
  let looked = 0;
  let passes = 0;
  while (passes < t.hands.length) {
    const mine = t.hands[t.turn];
    looked += mine.length + 2;
    let [best, end, most] = [-1, 0 as 0 | 1, -1];
    const [a, b] = t.ends;
    for (const tile of mine) {
      for (const e of a === b && !t.fives ? ONE : BOTH) {
        const near = t.ends[e];
        if (HIGH[tile] !== near && LOW[tile] !== near) continue;
        const far = farOf(tile, near);
        const worth = sense(mine, tile, far, t.ends[1 - e], pointsFor(t, tile, e, far));
        if (worth > most) [best, end, most] = [tile, e, worth];
      }
    }
    if (best < 0) {
      if (t.left > 0) {
        t.left--;
        mine.push(t.yard.pop()!);
        continue;
      }
      passes++;
    } else {
      passes = 0;
      if (put(t, best, end)) {
        if (!t.hands[t.turn].length) count(t, t.turn);
        return looked;
      }
    }
    t.turn = (t.turn + 1) % t.hands.length;
  }
  count(t, -1);
  return looked;
}

/** What winning the match is worth, in points, beside points that only bring it nearer. */
const WIN = 60;
/** How well a side did: its own points against the best of the others'. Points past the target are worth nothing. */
function gain(t: Table, side: number): number {
  const worth = t.made.map((n, s) => (n >= t.need[s] ? t.need[s] + WIN : n));
  let others = 0;
  for (let s = 0; s < worth.length; s++) if (s !== side) others += worth[s];
  return worth[side] - others / (worth.length === 2 ? 1 : 1.5);
}

type Choice = { move: Move; tile: number; end: 0 | 1 };

/** The tiles this seat can't see, dealt out so that nobody holds a number they are known to be without. */
function dealt(unseen: readonly number[], sizes: readonly number[], lacks: readonly number[][], rng: Rng): { hands: number[][]; yard: number[] } {
  // Whoever is known to lack the most is dealt first, while there is the most to choose from.
  const order = sizes.map((_, s) => s).filter((s) => sizes[s]).sort((a, b) => lacks[b].length - lacks[a].length);
  for (let tries = 0; ; tries++) {
    let pool = rng.shuffle(unseen);
    const hands: number[][] = sizes.map(() => []);
    let short = false;
    for (const s of order) {
      const rest: number[] = [];
      for (const t of pool) {
        const may = tries > 6 || !(lacks[s].includes(HIGH[t]) || lacks[s].includes(LOW[t]));
        if (may && hands[s].length < sizes[s]) hands[s].push(t);
        else rest.push(t);
      }
      if (hands[s].length < sizes[s]) short = true;
      pool = rest;
    }
    if (!short) return { hands, yard: pool };
  }
}

/** How much hard thinks about one move, in tiles looked at while it plays hands out. At this the dearest move takes about a third of the time a hosted
 * table allows: `packages/host/test/rules.test.ts` measures it. */
const BUDGET = 60_000;
/** Deals tried at most: more hardly helps when the hand is nearly over. */
const DEALS = 300;

function think(v: View, seat: number, choices: Choice[], rng: Rng): Move {
  const mine = v.hand.map((t) => NUMBER.get(t)!);
  const seen = new Set([...mine, ...v.line.tiles.map((t) => NUMBER.get(t.tile)!)]);
  const unseen = dominoes.set(v.house.set).map((t) => NUMBER.get(t)!).filter((t) => !seen.has(t));
  const names = [...new Set(v.seats.map((s) => v.sides[s]))];
  const side = v.seats.map((s) => names.indexOf(v.sides[s]));
  const sizes = v.seats.map((s, i) => (i === seat ? 0 : v.handSizes[s]));
  const lacks = v.seats.map((s) => v.lacks[s]);
  const at = v.line.tiles;
  const doubled = (i: number) => (dominoes.isDouble(at[i].tile) ? 2 : 1);
  const ends: [number, number] = at.length ? [at[0].left, at.at(-1)!.right] : [-1, -1];
  const open: [number, number] = at.length ? [ends[0] * doubled(0), ends[1] * doubled(at.length - 1)] : [0, 0];
  const need = names.map((n) => v.house.target - v.scores[n]);
  const total = choices.map(() => 0);
  for (let [n, looked] = [0, 0]; n < DEALS && looked < BUDGET; n++) {
    looked += unseen.length;
    const { hands, yard } = dealt(unseen, sizes, lacks, rng);
    choices.forEach((c, i) => {
      const t: Table = { hands: hands.map((h, s) => (s === seat ? [...mine] : [...h])), yard: [...yard], left: v.house.rules === 'block' ? 0 : Math.max(0, yard.length - KEPT), ends: [...ends], open: [...open], turn: seat, side, fives: v.house.rules === 'fives', made: names.map(() => 0), need };
      if (!put(t, c.tile, c.end)) {
        t.turn = (seat + 1) % t.hands.length;
        looked += playOut(t);
      } else if (!t.hands[seat].length) count(t, seat);
      total[i] += gain(t, side[seat]);
    });
  }
  return choices[total.indexOf(Math.max(...total))].move;
}

/** How often easy plays whatever comes to hand. */
const SLIP = 0.75;

export function chooseMove(v: View, seat: string, legal: readonly Move[], rng: Rng, difficulty: BotDifficulty): Move {
  if (legal.length < 2) return legal[0];
  if (difficulty === 'easy' && rng.next() < SLIP) return legal[rng.int(legal.length)];
  const ends = dominoes.ends(v.line);
  const choices = legal.flatMap((move): Choice[] => {
    if (move.kind === 'lead') return [{ move, tile: NUMBER.get(move.tile)!, end: 0 as const }];
    // With the same number at both ends it makes no difference which one a tile joins.
    if (move.kind !== 'play' || (move.end === 'right' && ends!.left === ends!.right && legal.some((m) => m.kind === 'play' && m.tile === move.tile && m.end === 'left') && v.house.rules !== 'fives')) return [];
    return [{ move, tile: NUMBER.get(move.tile)!, end: move.end === 'left' ? 0 as const : 1 as const }];
  });
  if (choices.length < 2) return choices[0].move;
  if (difficulty === 'hard') return think(v, v.seats.indexOf(seat), choices, rng);

  const mine = v.hand.map((t) => NUMBER.get(t)!);
  const [first, last] = [v.line.tiles[0], v.line.tiles.at(-1)];
  let [best, most] = [choices[0], -1];
  for (const c of choices) {
    const near = c.end ? last?.right : first?.left;
    const far = near === undefined ? HIGH[c.tile] : farOf(c.tile, near);
    const other = near === undefined ? LOW[c.tile] : c.end ? first.left : last!.right;
    const line = c.move.kind === 'play' ? dominoes.join(v.line, c.move.tile, c.move.end)! : dominoes.lead((c.move as { tile: string }).tile);
    const worth = sense(mine, c.tile, far, other, v.house.rules === 'fives' ? scoreEnds(dominoes.open(line)) : 0);
    if (worth > most) [best, most] = [c, worth];
  }
  return best.move;
}
