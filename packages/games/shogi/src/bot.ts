// The Shogi bots. A hard one first looks for a mate by checks alone, then reads ahead with tabletop's `ponder`. This file tells them what a
// position is worth: the pieces, those in hand, and how near each king has its own golds and the other side's attackers.
import type { BotDifficulty, Rng } from '@boardgamecommons/core';
import { ponder, type Ground } from '@boardgamecommons/tabletop';
import { BISHOP, Board, dropped, from, KING, PROMOTED, ROOK, to, type Ply, type Side } from './board.ts';
import { GOLD, PRICE, SILVER, TAKEN } from './worth.ts';

/** How much work one move may take, how many moves ahead it may look, how far it looks for a mate, and how badly it judges. Work is counted and
 * never timed. Hard uses about 600 of the 1,000 ms a hosted bot has. */
export const LEVELS = {
  easy: { budget: 6000, ahead: 1, mate: 0, blur: 70 },
  normal: { budget: 24000, ahead: 2, mate: 1, blur: 0 },
  hard: { budget: 56000, ahead: 30, mate: 7, blur: 0 },
} as const;
/** Easy sometimes plays any move at all. */
const SLIP = 0.05;

/** How far apart two squares are, in king's steps, by the difference between them. */
const APART = new Uint8Array(512);
for (let dy = -8; dy < 9; dy++) for (let dx = -8; dx < 9; dx++) APART[dy * 16 + dx + 256] = Math.max(Math.abs(dy), Math.abs(dx));
/** What a gold or a silver adds beside its own king, by how far off it is, and what each piece adds near the other one. */
const GUARD = [0, 34, 20, 6, 0, 0, 0, 0, 0];
const HUNT = [0, 42, 34, 18, 8, 0, 0, 0, 0];
const HUNTER = new Uint8Array(16);
for (const kind of [SILVER, GOLD, 9, 10, 11, 12]) HUNTER[kind] = 1;
for (const kind of [BISHOP, ROOK, BISHOP + PROMOTED, ROOK + PROMOTED]) HUNTER[kind] = 1;
/** The most that kings are likely to add up to. */
const MARGIN = 260;

/** How good a position is for whoever is to move. Far outside `low` to `high` a rough answer does. */
export function weigh(b: Board, low: number, high: number): number {
  const rough = (b.side ? -b.sum : b.sum) + 12;
  if (rough >= high + MARGIN || rough <= low - MARGIN) return rough;
  const { at } = b;
  let kings = 0;
  for (let side = 0; side < 2; side++) {
    const men = b.men[side];
    const own = b.kings[side];
    const theirs = b.kings[side ^ 1];
    let [guard, hunt, hunters] = [0, 0, 0];
    for (let k = b.count[side] - 1; k >= 0; k--) {
      const sq = men[k];
      const kind = at[sq] & 15;
      if (!HUNTER[kind]) continue;
      if (kind === GOLD || kind === SILVER) guard += GUARD[APART[sq - own + 256]];
      const near = HUNT[APART[sq - theirs + 256]];
      if (near) (hunt += near), hunters++;
    }
    // One attacker does little alone. Pieces in hand join in where some are near already.
    if (hunters) for (let kind = SILVER; kind <= ROOK; kind++) if (b.hand[side * 8 + kind]) hunt += 14;
    const worth = guard + (hunt * Math.min(hunters, 4)) / 3;
    kings += side ? -worth : worth;
  }
  kings |= 0;
  return rough + (b.side ? -kings : kings);
}

const ground = (b: Board): Ground => ({
  key: () => b.key,
  moves: (loud) => b.moves(loud ? 'loud' : 'wise'),
  play: (m) => b.play(m),
  back: () => b.back(),
  check: () => b.check(),
  pass: () => b.pass(),
  weigh: (low, high) => weigh(b, low, high),
  gain(m) {
    const taken = TAKEN[b.at[(m >> 8) & 255] & 15];
    return m >> 16 ? taken + PRICE[(b.at[m & 255] & 15) + PROMOTED] - PRICE[b.at[m & 255] & 15] : taken;
  },
  risk: (m) => (dropped(m) ? PRICE[m & 255] : PRICE[b.at[m & 255] & 15]),
  habit: (m) => (b.side << 12) | ((dropped(m) || b.at[m & 255] & 15) << 8) | ((m >> 8) & 255),
  // A dear piece for a cheap one that something guards.
  foolish(m) {
    const z = to(m);
    const risk = TAKEN[b.at[from(m)] & 15];
    return (b.at[from(m)] & 15) !== KING && TAKEN[b.at[z] & 15] + 60 < risk && b.hitter(z, (b.side ^ 1) as Side) !== 0;
  },
});

/** Looks for a mate in which every move is check, one longer at a time. Drops in hand make these long and hard to see, and they decide games. */
class Hunter {
  private readonly b: Board;
  left: number;
  constructor(b: Board, budget: number) {
    this.b = b;
    this.left = budget;
  }
  /** A checking move that mates within `deep` moves of either player, or 0. */
  hunt(deep: number): Ply {
    const { b } = this;
    const all = b.moves('wise');
    this.left -= 8 + ((all.length * 3) >> 3);
    for (const m of all) {
      if (!b.threatens(m)) continue;
      this.left -= 3;
      if (this.left < 0) return 0;
      if (!b.play(m)) continue;
      const mate = b.check() && this.lost(deep - 1);
      b.back();
      if (mate) return m;
    }
    return 0;
  }
  /** Whether every way out of this check runs into mate. */
  private lost(deep: number): boolean {
    const { b } = this;
    const outs = b.moves('wise');
    this.left -= 8 + ((outs.length * 3) >> 3);
    for (const m of outs) {
      this.left -= 3;
      if (deep <= 0 && this.left > 0) {
        if (!b.play(m)) continue;
        b.back();
        return false;
      }
      if (this.left < 0) return false;
      if (!b.play(m)) continue;
      const mate = this.hunt(deep - 1);
      b.back();
      if (!mate) return false;
    }
    return true;
  }
}
/** The first move of a mate by checks alone within `deep` moves, or 0. */
export function findMate(b: Board, deep: number, budget: number): Ply {
  const hunter = new Hunter(b, budget);
  for (let k = 1; k <= deep && hunter.left > 0; k += 2) {
    const m = hunter.hunt(k);
    if (m) return m;
  }
  return 0;
}

export type Past = { key: number; check: boolean }[];
/** What a level would play here, and what it thinks that is worth. A dropped pawn may not mate, and a win by entering is taken at once by the
 * caller, so nothing here has to know of either. */
export function choose(b: Board, legal: readonly Ply[], past: Past, rng: Rng, difficulty: BotDifficulty): Ply {
  const { budget, ahead, mate, blur } = LEVELS[difficulty];
  if (difficulty === 'easy' && rng.next() < SLIP) return legal[rng.int(legal.length)];
  if (mate) {
    const m = findMate(b, mate, budget >> 2);
    if (m) return m;
  }
  const good = b.moves('wise');
  const wise = legal.filter((m) => good.includes(m));
  // Every king left without a choice has only moves that are wise.
  return ponder(ground(b), wise.length ? wise : legal, { budget, ahead, blur, past, perpetualLoses: true, rng })!.move;
}
