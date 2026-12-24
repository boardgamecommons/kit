// Two teams of two. Partners share a code the other team must not learn, write to each other alone, and win together:
// everything the rules contract has for teams, and a roll, which can't be undone.
import type { Game } from '@boardgamecommons/core';
import { dice, teams, type Dice, type Teams } from '@boardgamecommons/tabletop';

export type State = { seats: string[]; teams: Teams; codes: Record<string, string>; scores: Record<string, number>; die: Dice; turn: number };
type Move = { type: 'roll' | 'pass' | 'code' };
const NAMES = ['Red', 'Blue'];
const TURNS = 12;
const over = (s: State) => s.turn >= TURNS;

const game: Game<State, Move> = {
  id: 'partners',
  name: 'Partners fixture',
  minSeats: 4,
  maxSeats: 4,
  setup: ({ seats, rng }) => ({
    seats: [...seats],
    teams: teams.split(seats, NAMES),
    codes: Object.fromEntries(NAMES.map((t) => [t, `${t}-${rng.int(1e9)}`])),
    scores: Object.fromEntries(NAMES.map((t) => [t, 0])),
    die: dice.create(1),
    turn: 0,
  }),
  activeSeats: (s) => (over(s) ? [] : [s.seats[s.turn % 4]]),
  getLegalMoves: (s, seat) => (!over(s) && s.seats[s.turn % 4] === seat ? [{ type: 'roll' }, { type: 'pass' }, { type: 'code' }] : []),
  applyMove(s, seat, { type }, rng) {
    const team = s.teams[seat];
    const next = { ...s, turn: s.turn + 1 };
    if (type === 'pass') return { ok: true, state: next, events: [{ type: 'pass', seat }] };
    if (type === 'code') {
      const code = `${team}-${rng.int(1e9)}`;
      return { ok: true, state: { ...next, codes: { ...s.codes, [team]: code } }, events: [{ type: 'code', code, visibleTo: teams.side(s.teams, seat) }] };
    }
    const die = dice.roll(s.die, rng);
    return { ok: true, state: { ...next, die, scores: { ...s.scores, [team]: s.scores[team] + dice.total(die) } }, events: [{ type: 'roll', seat, value: dice.total(die) }] };
  },
  projectView: (s, seat) => ({ turn: s.turn, die: s.die, scores: s.scores, ...(seat === null ? {} : { code: s.codes[s.teams[seat]] }) }),
  outcome(s) {
    if (!over(s)) return null;
    const best = Math.max(...Object.values(s.scores));
    return teams.outcome(s.teams, NAMES.filter((t) => s.scores[t] === best), s.scores);
  },
  teams: (s) => s.teams,
  teamChat: (s) => (over(s) ? [] : s.seats),
  secretsFor: (s, seat) => Object.entries(s.codes).filter(([t]) => seat === null || s.teams[seat] !== t).map(([, code]) => code),
  secretAudiences: (s) => Object.fromEntries(Object.entries(s.codes).map(([t, code]) => [code, s.seats.filter((x) => s.teams[x] === t)])),
  computeBotMove: () => ({ type: 'roll' }),
  handleAbandon: (s) => s,
};

export default game;
