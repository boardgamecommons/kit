// The Chinese Chess bots read ahead with tabletop's `ponder`. This file tells them what a position is worth: the men and where they stand, room for
// the horses, and cannons that bear on a general.
import type { BotDifficulty, Rng } from '@boardgamecommons/core';
import { ponder, type Ground } from '@boardgamecommons/tabletop';
import { type Board, CANNON, CHARIOT, column, GENERAL, HORSE, type Ply } from './board.ts';

/** How much work one move may take, how many moves ahead it may look, and how badly it judges, in hundredths of a soldier. Work is counted and
 * never timed. Hard uses about 600 of the 1,000 ms a hosted bot has. */
export const LEVELS = {
  easy: { budget: 8000, ahead: 1, blur: 60 },
  normal: { budget: 20000, ahead: 2, blur: 0 },
  hard: { budget: 84000, ahead: 30, blur: 0 },
} as const;
/** Easy sometimes plays any move at all. */
const SLIP = 0.05;

/** What a man is worth when it is taken, by its kind. */
const PRICE = [0, 120, 200, 200, 400, 450, 900, 2000];
/** The most that anything but men and points is likely to add up to. */
const MARGIN = 120;
const STRAIGHT = [-16, -1, 1, 16];

/** How good a position is for whoever is to move. Far outside `low` to `high` a rough answer does. */
export function weigh(b: Board, low: number, high: number): number {
  if (b.quiet >= 100 || b.dead()) return 0;
  const { at, fight } = b;
  const rough = ((b.early * fight + b.late * (16 - fight)) / 16) | 0;
  const guess = (b.side ? -rough : rough) + 10;
  if (guess >= high + MARGIN || guess <= low - MARGIN) return guess;
  let more = 0;
  for (let side = 0; side < 2; side++) {
    const men = b.men[side];
    const general = b.generals[side ^ 1];
    let sum = 0;
    for (let k = b.count[side] - 1; k >= 0; k--) {
      const on = men[k];
      const kind = at[on] & 7;
      if (kind === HORSE) {
        // Every man beside a horse shuts two of its jumps.
        for (let i = 0; i < 4; i++) if (at[on + STRAIGHT[i]]) sum -= 7;
      } else if (kind === CANNON) {
        // On the general's own file with nothing between them, any man that steps in is check. With two there, any that steps out is.
        if (column(on) !== column(general)) continue;
        const d = on < general ? 16 : -16;
        let between = 0;
        for (let step = on + d; step !== general; step += d) if (at[step]) between++;
        if (!between) sum += 70;
        else if (between === 2) sum += 18;
      } else if (kind === CHARIOT) {
        // A chariot shut in on both sides and ahead is hardly there.
        if (at[on + 1] && at[on - 1] && at[on + (side ? 16 : -16)]) sum -= 22;
      }
    }
    more += side === b.side ? sum : -sum;
  }
  return guess + more;
}

const ground = (b: Board): Ground => ({
  key: () => b.key,
  moves: (loud) => b.moves(loud && !b.check()),
  play: (m) => b.play(m),
  back: () => b.back(),
  check: () => b.check(),
  pass: () => b.pass(),
  weigh: (low, high) => weigh(b, low, high),
  gain: (m) => PRICE[b.at[m >> 8] & 7],
  risk: (m) => PRICE[b.at[m & 255] & 7],
  habit: (m) => (b.at[m & 255] << 8) | (m >> 8),
  // A dear man for a cheap one that something guards.
  foolish(m) {
    const kind = b.at[m & 255] & 7;
    return kind !== GENERAL && PRICE[b.at[m >> 8] & 7] + 60 < PRICE[kind] && b.guarded(m);
  },
});

/** What a bot does with its turn, choosing from the moves in `legal`. It takes a draw only when it is behind, and never gives up. */
export function choose(o: { board: Board; legal: readonly Ply[]; past: { key: number; check: boolean }[]; offered: boolean }, rng: Rng, difficulty: BotDifficulty): Ply | 'accept' {
  const { move, value } = ponder(ground(o.board), o.legal, { ...LEVELS[difficulty], past: o.past, perpetualLoses: true, rng })!;
  if (o.offered && value <= -40) return 'accept';
  return difficulty === 'easy' && rng.next() < SLIP ? o.legal[rng.int(o.legal.length)] : move;
}
