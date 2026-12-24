// The smallest whole game with dice: roll five up to three times, keeping what you like between rolls, then stop. Highest total wins.
import type { Game, SeatId } from '@boardgamecommons/core';
import { dice, type Dice } from '@boardgamecommons/tabletop';

export type State = { seats: SeatId[]; turn: number; dice: Dice; totals: { [seat: string]: number } };
export type Move = { kind: 'roll' } | { kind: 'keep'; die: number } | { kind: 'stop' };

const rollsUsed = (s: State) => Math.max(...s.dice.map((d) => d.rolls));

const game: Game<State, Move, State> = {
  id: 'dice-game',
  name: 'Dice fixture',
  minSeats: 1,
  maxSeats: 4,
  setup: ({ seats }) => ({ seats: [...seats], turn: 0, dice: dice.create(5), totals: {} }),
  activeSeats: (s) => (s.turn < s.seats.length ? [s.seats[s.turn]] : []),
  getLegalMoves(s) {
    if (!rollsUsed(s)) return [{ kind: 'roll' }];
    const loose = s.dice.flatMap((d, die) => (d.kept ? [] : [die]));
    return [...(loose.length && rollsUsed(s) < 3 ? [{ kind: 'roll' } as const] : []), ...loose.map((die) => ({ kind: 'keep' as const, die })), { kind: 'stop' }];
  },
  applyMove(s, seat, move, rng) {
    if (move.kind === 'keep') return { ok: true, state: { ...s, dice: dice.keep(s.dice, [move.die]) }, events: [{ type: 'kept', value: s.dice[move.die].value }] };
    if (move.kind === 'roll') {
      const rolled = dice.roll(s.dice, rng);
      return { ok: true, state: { ...s, dice: rolled }, events: [{ type: 'rolled', dice: dice.values(rolled) }], reveal: true };
    }
    const total = dice.total(s.dice);
    const turn = s.turn + 1;
    return { ok: true, state: { ...s, turn, totals: { ...s.totals, [seat]: total }, dice: turn < s.seats.length ? dice.create(5) : s.dice }, events: [{ type: 'stopped', total }] };
  },
  projectView: (s) => s,
  computeBotMove: (s) => (rollsUsed(s) ? { kind: 'stop' } : { kind: 'roll' }),
  handleAbandon: (s) => s,
  outcome(s) {
    if (s.turn < s.seats.length) return null;
    const best = Math.max(...Object.values(s.totals));
    return { winners: s.seats.filter((x) => s.totals[x] === best), scores: s.totals };
  },
};
export default game;
