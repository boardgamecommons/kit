// Crokinole (a Canadian folk game, public domain) for two, three, or four in pairs. Rules in ../RULES.md. physics.ts slides the discs.
import type { BotDifficulty, Game, GameEvent, Json, MoveResult, Outcome, SeatId } from '@boardgamecommons/core';
import { chooseFlick } from './bot.ts';
import { DISC, isqrt, RING, rotate, slide, type Slid, type Spot, type Watch } from './physics.ts';

/** A disc on the board. `side` is who it belongs to: a player, or a pair. */
export type Disc = Spot & { id: string; side: number };
export type Flick = {
  kind: 'flick';
  /** Where on your line, in hundredths of a degree round the board: 0 straight ahead of you, more to your right. */
  from: number;
  /** Which way, in hundredths of a degree: 0 at the middle of the board, more to your right. */
  angle: number;
  /** How hard, 1 to 100. */
  power: number;
};
export type Move = Flick | { kind: 'pass' };
/** A flick as it left the finger, with the finger's wobble in it: `slide` always plays it the same way. */
export type Shot = { seat: SeatId; side: number; id: string; from: number; angle: number; speed: number };
/** A round's score for each side, and how many twenties each made. */
export type Round = { points: number[]; twenties: number[] };
/** Everything that lies on the table in a round. */
export type Table = {
  /** On the board and still counting. */
  discs: Disc[];
  /** Each side's twenties, by id: set aside until the round is scored. */
  twenties: string[][];
  /** Out of play, in the ditch round the board. */
  ditch: Disc[];
};
export type State = Table & {
  seats: SeatId[];
  /** Rounds in the game. */
  rounds: number;
  /** Rounds finished, first to last. */
  done: Round[];
  /** What each side has won so far: 2 for a round, 1 for a shared one. */
  match: number[];
  /** Flicks taken this round. */
  taken: number;
  /** The last flick, and the table it was played on, so that anyone who looks can watch it. */
  last: { shot: Shot; before: Table; fouled: boolean } | null;
};

/** Flicks in a round, whoever is playing. */
export const SHOTS = 24;
/** The furthest from straight ahead a disc may start without touching the quarter's side lines, and the widest it may be aimed. */
export const REACH = 4200;
export const WIDEST = 8500;
export const POWER = 100;

export const sidesOf = (seats: number) => (seats === 3 ? 3 : 2);
export const sideOf = (s: Pick<State, 'seats'>, seat: SeatId) => s.seats.indexOf(seat) % sidesOf(s.seats.length);
/** How far round the board a seat sits, in hundredths of a degree. Two players face each other. */
export const facing = (s: Pick<State, 'seats'>, seat: SeatId) => s.seats.indexOf(seat) * (s.seats.length === 2 ? 18000 : 9000);
/** The seat whose turn it is, once `taken` flicks of a round are over. The start moves round one seat each round. */
export const turnOf = (s: Pick<State, 'seats' | 'done' | 'taken'>): SeatId => s.seats[(s.done.length + s.taken) % s.seats.length];
const over = (s: State) => s.done.length >= s.rounds;

/** Where a disc is put down to be flicked. */
export const startSpot = (from: number, face: number): Spot => rotate({ x: 0, y: RING.five }, face - from);
/** Which way a flick goes, from straight right. */
export const headingOf = (from: number, angle: number, face: number) => face - from + 27000 + angle;
/** Speed for a power, in thousandths of an inch a second. */
export const speedOf = (power: number) => 10_000 + power * 1000;

const far2 = (p: Spot) => p.x * p.x + p.y * p.y;
const within = (p: Spot, r: number) => far2(p) <= r * r;
/** What a disc lying there scores. One that touches a line counts for the ring outside it. */
export const worth = (p: Spot) => (within(p, RING.fifteen - DISC) ? 15 : within(p, RING.ten - DISC) ? 10 : within(p, RING.five - DISC) ? 5 : 0);
export function pointsOf(s: Pick<Table, 'discs' | 'twenties'>): number[] {
  const points = s.twenties.map((ids) => ids.length * 20);
  for (const d of s.discs) points[d.side] += worth(d);
  return points;
}

/** Whether a disc can be put down there, clear of every other. */
export function free(discs: readonly Spot[], from: number, face: number): boolean {
  const at = startSpot(from, face);
  return discs.every((d) => far2({ x: d.x - at.x, y: d.y - at.y }) >= 4 * DISC * DISC);
}
/** A free place on the line, as near `wanted` as there is, or null when discs block all of it. */
export function freeNear(discs: readonly Spot[], face: number, wanted = 0): number | null {
  for (let off = 0; off <= REACH * 2; off += 100)
    for (const from of [wanted + off, wanted - off]) if (Math.abs(from) <= REACH && free(discs, from, face)) return from;
  return null;
}

/** Where discs lie in the ditch, from the middle of the board. */
const DITCH = 13_750;
/** The place in the ditch nearest to `p` that is clear of the discs already there. */
function ditchSpot(p: Spot, ditch: readonly Spot[], face: number): Spot {
  const far = isqrt(far2(p));
  const at = far ? { x: Math.round((p.x * DITCH) / far) + 0, y: Math.round((p.y * DITCH) / far) + 0 } : rotate({ x: 0, y: DITCH }, face);
  for (let off = 0; off < 18000; off += 540)
    for (const to of [rotate(at, off), rotate(at, -off)]) if (ditch.every((d) => far2({ x: d.x - to.x, y: d.y - to.y }) >= 4 * DISC * DISC)) return to;
  return at;
}

/** What a flick did. */
export interface Result {
  slid: Slid;
  /** Every disc that was on the board, and the one flicked, last. `slid` follows them in this order. */
  all: Disc[];
  /** The discs that still count, twenties included, and those that don't. */
  discs: Disc[];
  sunk: Disc[];
  out: Disc[];
  /** It had to hit a rival disc, or reach the fifteen line, and did not. */
  fouled: boolean;
  /** A disc of the shooter's side hit a rival's. */
  hit: boolean;
}
/** Plays a shot on a board. */
export function resolve(before: readonly Disc[], shot: Shot, face: number, watch?: Watch): Result {
  const all: Disc[] = [...before, { ...startSpot(shot.from, face), id: shot.id, side: shot.side }];
  const me = before.length;
  const slid = slide(all, me, headingOf(shot.from, shot.angle, face), shot.speed, watch);
  const struck = new Set([me]);
  let hit = false;
  for (const h of slid.hits) {
    if (h.kind !== 'disc') continue;
    struck.add(h.a).add(h.b);
    if ((all[h.a].side === shot.side) !== (all[h.b].side === shot.side)) hit = true;
  }
  const { spots, fate } = slid;
  // With a rival on the board, a disc of yours must hit one. With none, the disc or one it struck must reach the fifteen line.
  const fair = before.some((d) => d.side !== shot.side) ? hit : [...struck].some((i) => fate[i] === 'hole' || (fate[i] === 'board' && within(spots[i], RING.fifteen + DISC)));
  const [discs, sunk, out]: [Disc[], Disc[], Disc[]] = [[], [], []];
  all.forEach((d, i) => {
    const counts = fair || !struck.has(i);
    const to = !counts ? out : fate[i] === 'hole' ? sunk : fate[i] === 'board' && within(spots[i], RING.five - DISC) ? discs : out;
    to.push({ ...d, ...spots[i] });
  });
  return { slid, all, discs, sunk, out, fouled: !fair, hit };
}
/** The table once every disc has gone where it belongs. */
export function tidy(before: Table, r: Result, face: number): Table {
  const ditch = [...before.ditch];
  for (const d of r.out) ditch.push({ ...d, ...ditchSpot(d, ditch, face) });
  return { discs: r.discs, twenties: before.twenties.map((ids, side) => [...ids, ...r.sunk.filter((d) => d.side === side).map((d) => d.id)]), ditch };
}

const whole = (n: unknown, low: number, high: number): n is number => typeof n === 'number' && Number.isInteger(n) && n >= low && n <= high;
/** A flick sent by a player, field by field: it goes into the log as it was sent, so nothing else may be in it. */
export const isFlick = (m: any): m is Flick =>
  m !== null && typeof m === 'object' && !Array.isArray(m) && m.kind === 'flick' && Object.keys(m).length === 4 && whole(m.from, -REACH, REACH) && whole(m.angle, -WIDEST, WIDEST) && whole(m.power, 1, POWER);

/** The most a finger wobbles, in hundredths of a degree and thousandths of the speed. Aiming by touch, by mouse and by keyboard get the same. */
export const wobble = (power: number) => ({ angle: 250 + 2 * power, speed: 60 });

const bare = (sides: number): Table => ({ discs: [], twenties: Array.from({ length: sides }, () => []), ditch: [] });

const crokinole: Game<State, Move, State> = {
  id: 'crokinole',
  name: 'Crokinole',
  minSeats: 2,
  maxSeats: 4,
  options: [{ id: 'rounds', label: 'Rounds', kind: 'range', min: 2, max: 8, step: 2, default: 4 }],

  setup: ({ seats, options }) => {
    const sides = sidesOf(seats.length);
    return { seats: [...seats], rounds: (options?.rounds as number | undefined) ?? 4, done: [], match: Array<number>(sides).fill(0), taken: 0, ...bare(sides), last: null };
  },

  activeSeats: (s) => (over(s) ? [] : [turnOf(s)]),

  // A few plain flicks to stand for all of them: allowsMove takes the rest. They are few because a lesson is checked down every way they lead.
  // The table aims in tenths of a degree, so nobody plays one by chance and is asked to confirm it.
  getLegalMoves(s, seat) {
    if (over(s) || seat !== turnOf(s)) return [];
    const face = facing(s, seat);
    const [middle, left, right] = [0, -2400, 2400].map((at) => freeNear(s.discs, face, at));
    if (middle === null || left === null || right === null) return [{ kind: 'pass' }];
    const flick = (from: number, angle: number, power: number): Flick => ({ kind: 'flick', from, angle, power });
    return [flick(middle, 1, 24), flick(middle, 1, 60), flick(middle, -601, 60), flick(middle, 601, 60), flick(left, 11, 24), flick(right, 21, 24)];
  },

  allowsMove: (s, seat, move) => isFlick(move) && !over(s) && seat === turnOf(s) && free(s.discs, move.from, facing(s, seat)),

  applyMove(s, seat, move, rng): MoveResult<State> {
    const no = (error: string) => ({ ok: false as const, error });
    if (over(s)) return no('The game is over, so no more moves can be made.');
    if (seat !== turnOf(s)) return no('It is not your turn yet.');
    const face = facing(s, seat);
    const side = sideOf(s, seat);
    const events: GameEvent[] = [];
    let next: State;
    if ((move as Move | null)?.kind === 'pass') {
      if (freeNear(s.discs, face) !== null) return no('You can only pass when there is no room to put a disc down.');
      next = { ...s, taken: s.taken + 1, last: null };
      events.push({ type: 'passed', seat });
    } else {
      if (!isFlick(move)) return no('Put a disc on your line, aim it at the board and flick.');
      if (!free(s.discs, move.from, face)) return no('There is a disc in the way there.');
      // Two throws make small slips likelier than large ones.
      const slip = (most: number) => rng.int(most + 1) + rng.int(most + 1) - most;
      const most = wobble(move.power);
      const angle = move.angle + slip(most.angle);
      const speed = Math.round((speedOf(move.power) * (1000 + slip(most.speed))) / 1000);
      const shot: Shot = { seat, side, id: `disc:${s.taken}`, from: move.from, angle, speed };
      const r = resolve(s.discs, shot, face);
      const before: Table = { discs: s.discs, twenties: s.twenties, ditch: s.ditch };
      next = { ...s, taken: s.taken + 1, ...tidy(before, r, face), last: { shot, before, fouled: r.fouled } };
      const [was, now] = [pointsOf(s), pointsOf(next)];
      events.push({
        type: 'flicked',
        seat,
        fouled: r.fouled,
        hit: r.hit,
        /** Twenties this side made, and rivals' discs sent to the ditch. */
        twenties: r.sunk.filter((d) => d.side === side).length,
        cleared: r.out.filter((d) => d.side !== side).length,
        /** Points gained by each side. */
        gained: now.map((n, i) => n - was[i]),
        from: shot.from,
        angle: shot.angle,
        speed: shot.speed,
      });
    }
    if (next.taken < SHOTS) return { ok: true, state: next, events };
    const points = pointsOf(next);
    const most = Math.max(...points);
    const best = points.filter((p) => p === most).length;
    const match = next.match.map((m, i) => m + (points[i] === most ? (best > 1 ? 1 : 2) : 0));
    const twenties = next.twenties.map((ids) => ids.length);
    events.push({ type: 'round', round: s.done.length + 1, points, twenties, match });
    const done = [...s.done, { points, twenties }];
    // The last round's discs stay where they lie, for everyone to look at.
    return { ok: true, state: { ...next, done, match, ...(done.length < s.rounds ? { taken: 0, ...bare(points.length) } : {}) }, events };
  },

  projectView: (s) => s,
  computeBotMove: (s, seat, rng, difficulty: BotDifficulty = 'normal') => chooseFlick(s, seat, rng, difficulty),
  handleAbandon: (s) => s,

  outcome(s): Outcome | null {
    if (!over(s)) return null;
    const most = Math.max(...s.match);
    const teams = s.seats.length === 4 ? { teamScores: Object.fromEntries(s.match.map((m, i) => [TEAMS[i], m])) } : {};
    return { winners: s.seats.filter((seat) => s.match[sideOf(s, seat)] === most), scores: Object.fromEntries(s.seats.map((seat) => [seat, s.match[sideOf(s, seat)]])), ...teams };
  },
};

/** Pairs sit across from each other. A table without pairs has no teams. */
export const TEAMS = ['Dark', 'Light'];
const withTeams: Game<State, Move, State> = { ...crokinole, teams: (s) => (s.seats.length === 4 ? Object.fromEntries(s.seats.map((seat) => [seat, TEAMS[sideOf(s, seat)]])) : {}) };

export default withTeams as unknown as Game<Json, Json, Json>;
