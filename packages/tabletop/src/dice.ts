// Dice: plain-JSON values and pure functions that return new ones, rolled from the `rng` the kernel hands to `setup` and `applyMove`.
// Undo never crosses a move that used `rng`, so nobody can take back a roll they don't like.
import type { Rng } from '@boardgamecommons/core';

export type Die = {
  sides: number;
  /** The side that is up, from 1. 0 until it is first rolled. */
  value: number;
  /** Set aside: `roll` leaves it as it lies. */
  kept: boolean;
  /** How often it has been rolled. The table watches this, so a die that lands on the same side again is still seen to roll. */
  rolls: number;
};
export type Dice = Die[];

const change = (d: Dice, which: readonly number[], to: (die: Die) => Die): Dice => {
  for (const i of which) if (!d[i]) throw new Error(`no die ${i}`);
  return d.map((die, i) => (which.includes(i) ? to(die) : die));
};
const thrown = (die: Die, rng: Rng): Die => ({ ...die, value: rng.int(die.sides) + 1, rolls: die.rolls + 1 });

export const dice = {
  /** `n` dice that nobody has rolled yet. */
  create: (n: number, sides = 6): Dice => {
    if (!Number.isInteger(sides) || sides < 2) throw new Error(`a die needs 2 sides or more, not ${sides}`);
    return Array.from({ length: n }, () => ({ sides, value: 0, kept: false, rolls: 0 }));
  },
  /** Rolls every die that is not kept. */
  roll: (d: Dice, rng: Rng): Dice => d.map((die) => (die.kept ? die : thrown(die, rng))),
  /** Rolls only these dice, by their places. Throws on a kept die or a place with none. */
  reroll: (d: Dice, which: readonly number[], rng: Rng): Dice =>
    change(d, which, (die) => {
      if (die.kept) throw new Error('a kept die cannot be rolled');
      return thrown(die, rng);
    }),
  /** Sets these dice aside. Throws on one that has not been rolled. */
  keep: (d: Dice, which: readonly number[]): Dice =>
    change(d, which, (die) => {
      if (!die.value) throw new Error('a die is rolled before it is kept');
      return { ...die, kept: true };
    }),
  /** Takes these dice back to roll again: all of them, unless you say which. */
  release: (d: Dice, which: readonly number[] = [...d.keys()]): Dice => change(d, which, (die) => ({ ...die, kept: false })),
  values: (d: Dice): number[] => d.map((die) => die.value),
  total: (d: Dice): number => d.reduce((sum, die) => sum + die.value, 0),
};
