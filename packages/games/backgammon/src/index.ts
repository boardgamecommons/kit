// Backgammon (public domain): dice, bearing off, matches with the Crawford rule, and a doubling cube when the table asks for one. Rules in
// ../RULES.md. A turn is one move, with every checker it plays. The next roll is thrown as a turn ends, unless that player may double first.
import type { BotDifficulty, Game, GameEvent, Json, MoveResult, Rng, SeatId } from '@boardgamecommons/core';
import { dice, type Dice } from '@boardgamecommons/tabletop';
import { BAR, land, longest, many, mine, nextSteps, numbers, OFF, read, START, step, stepsOf, theirs, ways, won, worth, written, type Position } from './board.ts';
import { position, rolled, walk, type Places, type Side } from './men.ts';
import { chooseTurn, wantsToDouble, wantsToTake, type Stakes } from './bot.ts';

export type { Places, Side };
export type Phase =
  /** May double, or roll. Only with the cube, and only for a player who may turn it. */
  | 'roll'
  | 'move'
  /** Offered a double: take it or give up the game. */
  | 'answer'
  /** A game of the match is over, and both players look at the board until they are ready. */
  | 'between'
  | 'over';
export type Passed = { type: 'stuck'; seat: SeatId; dice: number[] };
export type State = {
  seats: SeatId[];
  /** Points to win the match. 1 is a single game. */
  length: number;
  score: number[];
  game: number;
  phase: Phase;
  /** Whose turn it is. While a double waits for an answer, who offered it. */
  turn: Side;
  men: Places[];
  /** Each player's own two dice, as they last fell. */
  dice: Dice[];
  /** Which half of a double is being played, when it has too many ways to play it all as one move. */
  half?: 1 | 2;
  /** Null in a game without the cube. `owner` is null while it lies in the middle. */
  cube: { value: number; owner: Side | null } | null;
  /** The table plays with the cube, though this game may be the Crawford game. */
  doubling: boolean;
  /** The one game without the cube, after somebody first comes within a point of the match. */
  crawford: 'to come' | 'now' | 'over';
  /** The rolls since the last move that moved nothing, as the log has them. */
  passed: Passed[];
  /** Who is ready for the next game. */
  ready: boolean[];
  /** How the last game ended. */
  last: { side: Side; points: number; how: 'single' | 'gammon' | 'backgammon' | 'dropped' } | null;
};
export type Move = { kind: 'play'; steps: string } | { kind: 'roll' } | { kind: 'double' } | { kind: 'take' } | { kind: 'drop' } | { kind: 'next' };

const other = (side: Side): Side => (side ? 0 : 1);
const sideOf = (s: State, seat: SeatId): Side => (seat === s.seats[1] ? 1 : 0);
const MOST = 64;
/** The most ways to play a roll as one move. A host stops a move after 25 ms, which about 1,700 would use up, and the table would stick.
 * 368,000 rolls of bot play never had more than 1,016, but one can have over 2,000. */
const WAYS = 1200;

const lined = (): Places => {
  const places: Places = Array.from({ length: 26 }, () => []);
  let id = 0;
  for (const [point, n] of START) for (let k = 0; k < n; k++) places[point].push(id++);
  return places;
};

/** Whether a double could still change anything: not once winning at these stakes takes the match. */
export function mayDouble(s: State, side: Side): boolean {
  if (!s.cube || s.cube.value >= MOST || (s.cube.owner !== null && s.cube.owner !== side)) return false;
  return s.length === 1 || s.score[side] + s.cube.value < s.length;
}

const throwFor = (s: State, side: Side, rng: Rng): State => ({ ...s, turn: side, phase: 'move', dice: s.dice.map((d, i) => (i === side ? dice.roll(d, rng) : d)) });

/** Rolls for `side`, who has nothing left to decide first. A roll that moves nothing passes the turn on. */
function play(s: State, side: Side, rng: Rng, events: GameEvent[]): State {
  const next = throwFor(s, side, rng);
  const board = position(next.men, side);
  const [a, b] = rolled(next, side);
  // The order of a double's four moves changes nothing, so two and then two can end wherever four at once can.
  if (a === b && many(board, a) > WAYS) return { ...next, half: 1 };
  if (longest(board, rolled(next, side))) return next;
  const passed: Passed = { type: 'stuck', seat: s.seats[side], dice: dice.values(next.dice[side]) };
  events.push(passed);
  return begin({ ...next, passed: [...next.passed, passed] }, other(side), rng, events);
}

function begin(s: State, side: Side, rng: Rng, events: GameEvent[]): State {
  return mayDouble(s, side) ? { ...s, turn: side, phase: 'roll' } : play(s, side, rng, events);
}

/** Sets the board out and rolls one die each. The higher goes first, and plays both. */
function open(s: State, rng: Rng): State {
  const { crawford } = s;
  const cube: State['cube'] = s.doubling && crawford !== 'now' ? { value: 1, owner: null } : null;
  let first = dice.roll(dice.create(2), rng);
  while (first[0].value === first[1].value) first = dice.roll(first, rng);
  const turn: Side = first[0].value > first[1].value ? 0 : 1;
  const lie = s.dice.map((d, i) => (i === turn ? first.map((die, k) => ({ ...die, rolls: d[k].rolls + die.rolls })) : dice.create(2).map((die, k) => ({ ...die, rolls: d[k].rolls }))));
  return { ...s, men: [lined(), lined()], cube, turn, phase: 'move', dice: lie, ready: [false, false] };
}

function finish(s: State, side: Side, how: NonNullable<State['last']>['how'], events: GameEvent[]): State {
  const points = { single: 1, gammon: 2, backgammon: 3, dropped: 1 }[how] * (s.cube?.value ?? 1);
  const score = s.score.map((n, i) => (i === side ? n + points : n));
  const over = s.length === 1 || score[side] >= s.length;
  events.push({ type: 'won', seat: s.seats[side], how, points, score, over });
  return { ...s, score, last: { side, points, how }, phase: over ? 'over' : 'between', turn: side, ready: [false, false] };
}

function refuse(s: State, seat: SeatId, kind: unknown): string | null {
  if (s.phase === 'over') return 'The game is over, so no more moves can be made.';
  if (!backgammon.activeSeats(s).includes(seat)) return s.phase === 'between' ? 'The other player isn’t ready yet.' : 'It is not your turn yet.';
  if (s.phase === 'roll') return kind === 'roll' || kind === 'double' ? null : 'Roll your dice first, or double.';
  if (s.phase === 'answer') return kind === 'take' || kind === 'drop' ? null : 'Take the double, or drop and lose this game.';
  if (s.phase === 'between') return kind === 'next' ? null : 'Go on to the next game.';
  if (kind === 'double') return s.cube ? 'You can only double before you roll, when the cube is in the middle or yours.' : 'There is no doubling in this game.';
  return kind === 'play' ? null : 'Move your checkers.';
}

/** Why these steps are not a whole turn, or null when they are. */
function wrong(s: State, side: Side, steps: unknown): string | null {
  let p = position(s.men, side);
  let left = rolled(s, side);
  if (typeof steps !== 'string' || !steps) return 'Move your checkers.';
  if (!/^\d\d?\/\d\d?( \d\d?\/\d\d?){0,3}$/.test(steps)) return 'That is not a turn.';
  for (const [from, to] of stepsOf(steps)) {
    if (from > BAR || to > BAR) return 'That is not a point on the board.';
    if (won(p) || !left.length) return 'You have played all your dice.';
    if (!mine(p, from)) return 'You have no checker there.';
    if (from !== BAR && mine(p, BAR)) return 'Your checker on the bar has to come in first.';
    if (to >= from) return 'Your checkers move the other way.';
    const next = nextSteps(p, left);
    const fits = next.find((n) => n.from === from && n.to === to);
    if (fits) {
      [p, left] = [fits.after, fits.left];
      continue;
    }
    const lands = [...new Set(left)].map((die) => ({ die, at: land(p, from, die) }));
    if (lands.some(({ at }) => at === to)) return longest(p, left) > 1 ? 'You have to play as many dice as you can, and that would leave one unplayed.' : 'Only one die can be played, and it has to be the larger.';
    if (to === OFF) return p.subarray(7, BAR).some(Boolean) ? 'Bring all your checkers home before you take one off.' : 'No die takes that checker off.';
    if (theirs(p, to) > 1) return 'They hold that point with two or more checkers.';
    return 'None of your dice reaches that point.';
  }
  return won(p) || !longest(p, left) ? null : 'You still have a die to play.';
}

const stakes = (s: State, side: Side): Stakes => ({ value: s.cube?.value ?? 1, away: s.length === 1 ? null : [s.length - s.score[side], s.length - s.score[other(side)]] });

const backgammon: Game<State, Move, State> = {
  id: 'backgammon',
  name: 'Backgammon',
  minSeats: 2,
  maxSeats: 2,
  options: [
    { id: 'length', label: 'Match', kind: 'choice', choices: [{ value: 'one', label: 'One game' }, ...[3, 5, 7].map((n) => ({ value: `to${n}`, label: `First to ${n} points` }))], default: 'one' },
    { id: 'cube', label: 'Doubling cube', kind: 'switch', default: false },
  ],

  setup({ seats, rng, options }) {
    const length = Number(String(options?.length ?? '').replace(/\D/g, '')) || 1;
    return open({
      seats: seats.slice(0, 2), length, score: [0, 0], game: 1, phase: 'move', turn: 0, men: [], dice: [dice.create(2), dice.create(2)],
      cube: null, doubling: options?.cube === true, crawford: 'to come', passed: [], ready: [false, false], last: null,
    }, rng);
  },

  activeSeats(s) {
    if (s.phase === 'over') return [];
    if (s.phase === 'between') return s.seats.filter((_, i) => !s.ready[i]);
    return [s.seats[s.phase === 'answer' ? other(s.turn) : s.turn]];
  },

  getLegalMoves(s, seat) {
    if (!backgammon.activeSeats(s).includes(seat)) return [];
    if (s.phase === 'roll') return [{ kind: 'roll' }, { kind: 'double' }];
    if (s.phase === 'answer') return [{ kind: 'take' }, { kind: 'drop' }];
    if (s.phase === 'between') return [{ kind: 'next' }];
    return ways(position(s.men, s.turn), rolled(s, s.turn)).map((steps) => ({ kind: 'play', steps }));
  },

  applyMove(before, seat, move, rng): MoveResult<State> {
    const s = { ...before, passed: [] };
    const m = (move && typeof move === 'object' ? move : {}) as { kind?: unknown; steps?: unknown };
    const no = refuse(s, seat, m.kind);
    if (no) return { ok: false, error: no };
    const side = sideOf(s, seat);
    const events: GameEvent[] = [];
    const done = (state: State): MoveResult<State> => ({ ok: true, state, events });
    if (m.kind === 'next') {
      const ready = s.ready.map((r, i) => r || i === side);
      events.push({ type: 'ready', seat });
      if (!ready.every(Boolean)) return done({ ...s, ready });
      const near = s.score.some((n) => n === s.length - 1);
      const crawford = s.crawford === 'to come' ? (near ? 'now' : 'to come') : 'over';
      const next = open({ ...s, game: s.game + 1, crawford }, rng);
      events.push({ type: 'opened', seat: s.seats[next.turn], game: next.game, dice: dice.values(next.dice[next.turn]) });
      return done(next);
    }
    if (m.kind === 'roll') {
      const next = play(s, side, rng, events);
      if (!events.length) events.push({ type: 'rolled', seat, dice: dice.values(next.dice[side]) });
      return done(next);
    }
    if (m.kind === 'double') {
      events.push({ type: 'doubled', seat, to: s.cube!.value * 2 });
      return done({ ...s, phase: 'answer' });
    }
    if (m.kind === 'drop') {
      events.push({ type: 'dropped', seat });
      return done(finish(s, other(side), 'dropped', events));
    }
    if (m.kind === 'take') {
      const cube = { value: s.cube!.value * 2, owner: side };
      events.push({ type: 'took', seat, value: cube.value });
      return done(play({ ...s, cube }, s.turn, rng, events));
    }
    const why = wrong(s, side, m.steps);
    if (why) return { ok: false, error: why };
    const steps = stepsOf(m.steps as string);
    let p = position(s.men, side);
    const played = steps.map(([from, to]): { [key: string]: Json } => {
      const hit = to !== OFF && theirs(p, to) === 1;
      p = step(p, from, to);
      return hit ? { from, to, hit } : { from, to };
    });
    const { half, ...whole } = s;
    events.push({ type: 'moved', seat, dice: dice.values(s.dice[side]), steps: played, ...(half ? { half } : {}) });
    const after: State = { ...whole, men: walk(s.men, side, steps) };
    if (won(p)) return done(finish(after, side, (['single', 'gammon', 'backgammon'] as const)[worth(p) - 1], events));
    if (half === 1 && longest(p, rolled(s, side))) return done({ ...after, half: 2 });
    return done(begin(after, other(side), rng, events));
  },

  projectView: (s) => s,

  computeBotMove(s, seat, rng, difficulty: BotDifficulty = 'normal') {
    const side = sideOf(s, seat);
    if (s.phase === 'between') return { kind: 'next' };
    if (s.phase === 'roll') return { kind: wantsToDouble(position(s.men, side), stakes(s, side), rng, difficulty) ? 'double' : 'roll' };
    if (s.phase === 'answer') return { kind: wantsToTake(position(s.men, side), stakes(s, side), rng, difficulty) ? 'take' : 'drop' };
    return { kind: 'play', steps: written(chooseTurn(position(s.men, side), rolled(s, side), rng, difficulty)) };
  },

  handleAbandon: (s) => s,

  outcome(s) {
    if (s.phase !== 'over') return null;
    return { winners: [s.seats[s.last!.side]], scores: { [s.seats[0]]: s.score[0], [s.seats[1]]: s.score[1] } };
  },
};

export default backgammon as unknown as Game<Json, Json, Json>;
