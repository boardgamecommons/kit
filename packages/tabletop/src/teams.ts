// Teams: who plays with whom, as the plain JSON that `Game.teams` returns.
import type { Outcome, SeatId } from '@boardgamecommons/core';

/** Each seat's team, by the name players read. */
export type Teams = Record<SeatId, string>;

const seatsOf = (t: Teams, name: string): SeatId[] => Object.keys(t).filter((s) => t[s] === name);

export const teams = {
  /** Shares the seats out in turn, so partners sit across from each other: with two names, the first, third and fifth seats are one team. */
  split: (seats: readonly SeatId[], names: readonly string[]): Teams => {
    if (names.length < 2 || new Set(names).size !== names.length) throw new Error('teams need two names or more, all different');
    return Object.fromEntries(seats.map((s, i) => [s, names[i % names.length]]));
  },
  /** The seat and its partners. Give this to a private event's `visibleTo`, and to `secretAudiences` for what the team shares. */
  side: (t: Teams, seat: SeatId): SeatId[] => (t[seat] === undefined ? [seat] : seatsOf(t, t[seat])),
  /** The end of a game that these teams won: more than one for a tie, none when nobody did. */
  outcome: (t: Teams, won: readonly string[], teamScores?: Record<string, number>): Outcome => {
    for (const name of won) if (!seatsOf(t, name).length) throw new Error(`no team ${name}`);
    return { winners: Object.keys(t).filter((s) => won.includes(t[s])), ...(teamScores ? { teamScores } : {}) };
  },
};
