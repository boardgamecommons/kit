// The Hearts bots. They are handed what their seat may see and nothing else: this file never touches the rules' state.
// easy: normal's play with slips. normal: one-trick card sense. hard: deals the unseen cards out many ways that fit what
// has been played, plays each one on, and takes the card that costs least on average.
import type { BotDifficulty, Rng } from '@boardgamecommons/core';

export type Play = { seat: string; card: string };
export type Seen = {
  seats: string[];
  phase: 'pass' | 'play' | 'over';
  /** Places to the left that passed cards travel. */
  passTo: number;
  hand: string[];
  myPicks: string[];
  trick: Play[];
  /** This hand's finished tricks, each in play order. Every card in them was played face up. */
  tricks: Play[][];
  handSizes: { [seat: string]: number };
  broken: boolean;
  /** Shooting the moon takes 26 off the shooter, instead of giving 26 to everyone else. */
  moonDrops: boolean;
};
export type BotMove = { kind: 'play'; card: string } | { kind: 'pass'; card: string } | { kind: 'pass'; cards: [string, string, string] };

// A card is suit * 13 + rank, and a hand is four 13-bit rank masks, so a deal can be played out in a few microseconds.
const SUITS = 'CDSH';
const RANKS = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
const [S, H] = [2, 3];
const Q = 10;
const QS = S * 13 + Q;
const id = (card: string) => SUITS.indexOf(card.slice(-1)) * 13 + RANKS.indexOf(card.slice(0, -1));
const nameOf = (c: number) => RANKS[c % 13] + SUITS[Math.floor(c / 13)];
const high = (mask: number) => 31 - Math.clz32(mask);
const low = (mask: number) => high(mask & -mask);
const points = (c: number) => (c >= H * 13 ? 1 : c === QS ? 13 : 0);

/** Deals the hard bot imagines for each decision. About 0.1 s in the QuickJS sandbox. */
const PLAY_DEALS = 24;
const PASS_DEALS = 10;
const PASS_CHOICES = 6;

type Trick = { led: number; top: number; count: number; points: number };
type Table = { hands: Int32Array; broken: boolean; first: boolean; queenOut: boolean };

/** Card sense for `seat`: lead low, duck, and shed trouble when void. `sharp` also minds the queen of spades. */
function sense(t: Table, seat: number, trick: Trick, sharp: boolean, shortLead: boolean): number {
  const at = seat * 4;
  const h = t.hands;
  if (trick.count === 0) {
    if (t.first) return 0;
    let [best, bestKey] = [-1, Infinity];
    for (let s = 0; s < 3; s++) {
      const mask = h[at + s];
      if (!mask) continue;
      const risky = sharp && s === S && !t.queenOut && mask >> Q !== 0;
      let size = 0;
      if (shortLead) for (let m = mask; m; m &= m - 1) size++;
      const key = low(mask) * 4 + size + (risky ? 100 : 0);
      if (key < bestKey) [best, bestKey] = [s * 13 + low(mask), key];
    }
    return best >= 0 ? best : H * 13 + low(h[at + H]);
  }
  const mine = h[at + trick.led];
  if (mine) {
    const under = mine & ((1 << trick.top) - 1);
    const base = trick.led * 13;
    // Under the king or ace of spades the queen goes; otherwise the highest card that still ducks.
    if (under) return base + high(under);
    const safe = trick.led === S ? mine & ~(1 << Q) : mine;
    if (safe && trick.count === 3 && (sharp || trick.points === 0)) return base + high(safe);
    return base + low(safe || mine);
  }
  const clean = h[at] | h[at + 1] | (h[at + S] & ~(1 << Q));
  const mayScore = !t.first || !clean;
  if (mayScore && h[at + S] & (1 << Q)) return QS;
  if (sharp && !t.queenOut && h[at + S] >> (Q + 1)) return S * 13 + high(h[at + S]);
  if (mayScore && h[at + H]) return H * 13 + high(h[at + H]);
  let best = -1;
  for (let s = 0; s < 3; s++) {
    const mask = s === S ? h[at + s] & ~(1 << Q) : h[at + s];
    if (mask && (best < 0 || high(mask) > best % 13)) best = s * 13 + high(mask);
  }
  return best;
}

/** Plays the hand out by card sense and returns the points each seat ends it with, the moon included. */
function playOut(t: Table, leader: number, trick: Trick, best: number, taken: number[], firstCard: number, moonDrops: boolean): number[] {
  let seat = (leader + trick.count) % 4;
  let next = firstCard;
  for (;;) {
    const card = next >= 0 ? next : sense(t, seat, trick, true, false);
    next = -1;
    const suit = Math.floor(card / 13);
    const rank = card % 13;
    t.hands[seat * 4 + suit] &= ~(1 << rank);
    if (trick.count === 0) [trick.led, trick.top, best] = [suit, rank, seat];
    else if (suit === trick.led && rank > trick.top) [trick.top, best] = [rank, seat];
    trick.points += points(card);
    if (suit === H) t.broken = true;
    if (card === QS) t.queenOut = true;
    if (++trick.count < 4) {
      seat = (seat + 1) % 4;
      continue;
    }
    taken[best] += trick.points;
    trick.count = trick.points = 0;
    t.first = false;
    seat = best;
    const at = seat * 4;
    if (!(t.hands[at] | t.hands[at + 1] | t.hands[at + 2] | t.hands[at + 3])) break;
  }
  const moon = taken.indexOf(26);
  if (moon < 0) return taken;
  const [shooter, others] = moonDrops ? [-26, 0] : [0, 26];
  return taken.map((_, i) => (i === moon ? shooter : others));
}

/** What a finished hand costs `me`: its own points, less a share of what the others took. */
const cost = (end: number[], me: number) => end[me] - (end[0] + end[1] + end[2] + end[3] - end[me]) / 3;

/** Deals `cards` to the other seats at random, never giving a seat a suit it has shown it is out of. */
function dealUnseen(cards: number[], room: number[], isOut: boolean[], rng: Rng): Int32Array {
  const freedom = (c: number) => room.reduce((n, r, s) => n + (r > 0 && !isOut[s * 4 + Math.floor(c / 13)] ? 1 : 0), 0);
  const order = rng.shuffle(cards).map((c) => ({ c, f: freedom(c) })).sort((a, b) => a.f - b.f);
  let hands = new Int32Array(16);
  for (let attempt = 0; attempt < 12; attempt++) {
    hands = new Int32Array(16);
    const left = [...room];
    let stuck = false;
    for (const { c } of order) {
      const suit = Math.floor(c / 13);
      // The last attempt ignores the voids, so there is always a deal to think about.
      const fits = (s: number) => left[s] > 0 && (attempt === 11 || !isOut[s * 4 + suit]);
      let total = 0;
      for (let s = 0; s < 4; s++) if (fits(s)) total += left[s];
      if (!total) {
        stuck = true;
        break;
      }
      let at = rng.int(total);
      for (let s = 0; s < 4; s++) {
        if (!fits(s)) continue;
        at -= left[s];
        if (at >= 0) continue;
        hands[s * 4 + suit] |= 1 << (c % 13);
        left[s]--;
        break;
      }
    }
    if (!stuck) return hands;
  }
  return hands;
}

/** How much a seat wants rid of a card before play. */
function danger(c: number, counts: number[], voids: boolean): number {
  const suit = Math.floor(c / 13);
  const rank = c % 13;
  if (c === QS) return 100;
  if (suit === S && rank > Q) return 90;
  if (suit === H) return 50 + rank;
  // Emptying a short minor suit lets points be thrown away early.
  return rank + (voids && suit < S && counts[suit] <= 3 ? (4 - counts[suit]) * 18 : 0);
}

function byDanger(cards: number[], voids: boolean): number[] {
  const counts = [0, 0, 0, 0];
  for (const c of cards) counts[Math.floor(c / 13)]++;
  return [...cards].sort((a, b) => danger(b, counts, voids) - danger(a, counts, voids) || a - b);
}

const masks = (cards: number[]) => {
  const out = [0, 0, 0, 0];
  for (const c of cards) out[Math.floor(c / 13)] |= 1 << (c % 13);
  return out;
};
const cardsOf = (hands: Int32Array, seat: number) => {
  const out: number[] = [];
  for (let s = 0; s < 4; s++) for (let m = hands[seat * 4 + s]; m; m &= m - 1) out.push(s * 13 + low(m));
  return out;
};
const everyCard = Array.from({ length: 52 }, (_, c) => c);

/** Tries the likeliest passes against imagined deals in which every other seat passes its own trouble. */
function thinkPass(v: Seen, me: number, mine: number[], rng: Rng): number[] {
  const pool = byDanger(mine, true).slice(0, PASS_CHOICES);
  const unseen = everyCard.filter((c) => !mine.includes(c));
  const deals = Array.from({ length: PASS_DEALS }, () => {
    const hands = dealUnseen(unseen, [0, 1, 2, 3].map((s) => (s === me ? 0 : 13)), Array(16).fill(false), rng);
    return [0, 1, 2, 3].map((s) => (s === me ? [] : byDanger(cardsOf(hands, s), false)));
  });
  let [best, bestCost] = [pool.slice(0, 3), Infinity];
  for (let i = 0; i < pool.length; i++)
    for (let j = i + 1; j < pool.length; j++)
      for (let k = j + 1; k < pool.length; k++) {
        const give = [pool[i], pool[j], pool[k]];
        const sorted = [...give, ...mine.filter((c) => !give.includes(c))];
        let total = 0;
        for (const deal of deals) {
          const before = deal.map((cards, s) => (s === me ? sorted : cards));
          const hands = new Int32Array(16);
          let leader = 0;
          for (let s = 0; s < 4; s++) {
            const held = [...before[s].slice(3), ...before[(s - v.passTo + 4) % 4].slice(0, 3)];
            if (held.includes(0)) leader = s;
            hands.set(masks(held), s * 4);
          }
          const t = { hands, broken: false, first: true, queenOut: false };
          total += cost(playOut(t, leader, { led: 0, top: 0, count: 0, points: 0 }, 0, [0, 0, 0, 0], -1, v.moonDrops), me);
        }
        if (total < bestCost) [best, bestCost] = [give, total];
      }
  return best;
}

/** Plays each legal card on through the same imagined deals and returns the cheapest. */
function thinkPlay(v: Seen, me: number, mine: number[], legal: number[], table: Table, trick: Trick, winning: number, rng: Rng): number {
  const gone = new Set(mine);
  const isOut: boolean[] = Array(16).fill(false);
  const taken = [0, 0, 0, 0];
  for (const cards of [...v.tricks, v.trick]) {
    if (!cards.length) continue;
    const led = Math.floor(id(cards[0].card) / 13);
    let [winner, top, sum] = [0, -1, 0];
    for (const { seat, card } of cards) {
      const [s, c] = [v.seats.indexOf(seat), id(card)];
      gone.add(c);
      sum += points(c);
      if (Math.floor(c / 13) !== led) isOut[s * 4 + led] = true;
      else if (c % 13 > top) [winner, top] = [s, c % 13];
    }
    if (cards.length === 4) taken[winner] += sum;
  }
  const unseen = everyCard.filter((c) => !gone.has(c));
  const room = v.seats.map((s, i) => (i === me ? 0 : v.handSizes[s]));
  const leader = (me - trick.count + 4) % 4;
  const totals = legal.map(() => 0);
  for (let d = 0; d < PLAY_DEALS; d++) {
    const deal = dealUnseen(unseen, room, isOut, rng);
    deal.set(masks(mine), me * 4);
    legal.forEach((card, i) => {
      totals[i] += cost(playOut({ ...table, hands: deal.slice() }, leader, { ...trick }, winning, [...taken], card, v.moonDrops), me);
    });
  }
  return legal[totals.indexOf(Math.min(...totals))];
}

/** A move for `seat` from what it can see. `legal` is that seat's legal cards in the play phase. */
export function chooseMove(v: Seen, seat: string, legalCards: string[], rng: Rng, difficulty: BotDifficulty): BotMove {
  const me = v.seats.indexOf(seat);
  const mine = v.hand.map(id);
  if (v.phase === 'pass') {
    const left = mine.filter((c) => !v.myPicks.includes(nameOf(c)));
    const slip = difficulty === 'easy' && rng.next() < 0.45;
    const ranked = slip ? rng.shuffle(left) : byDanger(left, difficulty === 'hard');
    if (v.myPicks.length) return { kind: 'pass', card: nameOf(ranked[0]) };
    const three = (difficulty === 'hard' ? thinkPass(v, me, mine, rng) : ranked.slice(0, 3)).sort((a, b) => a - b).map(nameOf);
    return { kind: 'pass', cards: [three[0], three[1], three[2]] };
  }
  const legal = legalCards.map(id);
  if (legal.length === 1) return { kind: 'play', card: legalCards[0] };
  if (difficulty === 'easy' && rng.next() < 0.4) return { kind: 'play', card: legalCards[rng.int(legal.length)] };

  const trick: Trick = { led: 0, top: 0, count: v.trick.length, points: 0 };
  let winning = me;
  v.trick.forEach((p, i) => {
    const c = id(p.card);
    trick.points += points(c);
    if (i === 0) trick.led = Math.floor(c / 13);
    if (i === 0 || (Math.floor(c / 13) === trick.led && c % 13 > trick.top)) [trick.top, winning] = [c % 13, v.seats.indexOf(p.seat)];
  });
  const table: Table = {
    hands: new Int32Array(16),
    broken: v.broken,
    first: v.tricks.length === 0,
    queenOut: [...v.tricks, v.trick].some((cards) => cards.some((p) => p.card === 'QS')),
  };
  table.hands.set(masks(mine), me * 4);
  const card = difficulty === 'hard'
    ? thinkPlay(v, me, mine, legal, table, trick, winning, rng)
    // Some seats like to empty a short suit first when two leads are equally low.
    : sense(table, me, trick, false, me % 2 === 1);
  return { kind: 'play', card: nameOf(card) };
}
