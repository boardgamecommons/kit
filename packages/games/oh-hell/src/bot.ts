// The Oh Hell bots. They are handed what their seat may see and nothing else: this file never touches the rules' state.
// easy: normal's play with slips. normal: adds up each card's chance of a trick to make its bid, then plays the card that best keeps the bid
// within reach. hard: deals the unseen cards out many ways that fit what has been played and bid, plays each choice on, and takes the one that
// does most for its chance of winning the match.
import type { BotDifficulty, Rng } from '@boardgamecommons/core';
import { playingCards, tricks, type Play } from '@boardgamecommons/tabletop';
import type { House, Move } from './index.ts';
import { points, type Scoring } from './score.ts';

export type Seen = {
  seats: string[];
  house: House;
  phase: 'bid' | 'play' | 'over';
  /** Cards dealt to each player this hand. */
  size: number;
  /** The card turned up. Its suit is trumps, and nobody holds it. */
  turned: string;
  hand: string[];
  bids: { [seat: string]: number | null };
  trick: Play[];
  /** This hand's finished tricks, each in play order. Every card in them was played face up. */
  tricks: Play[][];
  handSizes: { [seat: string]: number };
  leader: string;
  scores: { [seat: string]: number };
  /** The one bid this seat may not make. */
  barred: number | null;
  /** Hands still to come after this one. */
  handsLeft: number;
};

// A card is suit * 13 + rank, and a hand is four 13-bit rank masks, so a deal can be played out quickly.
const { number: id, at: nameOf, masks } = playingCards;
const high = (mask: number) => 31 - Math.clz32(mask);
// How many cards a mask holds, from a table of its halves: the whole table would cost too much each time the rules load.
const COUNT: number[] = [0];
for (let m = 1; m < 128; m++) COUNT[m] = COUNT[m >> 1] + (m & 1);
const size = (mask: number) => COUNT[mask & 127] + COUNT[mask >> 7];
const suitOf = (c: number) => (c / 13) | 0;
const everyCard = Array.from({ length: 52 }, (_, c) => c);

/** How much the hard bot thinks about one decision, in cards played out. Dealing the unseen cards costs about as much as playing 90. */
const THOUGHT = 7000;
const DEALING = 90;
const MOST_DEALS = 60;
/** The chance that a higher trump still out takes the trick from a lower one, and that a side suit is not led in a trick. Both were tuned by
 * playing normal against itself for the most bids made exactly (`TRICKS_CROWDED` too). */
const OVERTRUMPED = 0.85;
const NOT_LED = 0.92;
/** How far a bid gives way when the others have bid more than their share, as part of the tricks they are over by. */
const TRICKS_CROWDED = 0.1;

type Table = {
  n: number;
  trump: number;
  scoring: Scoring;
  /** Four suits for each seat. */
  hands: Int32Array;
  /** Cards nobody can still play, by suit: those already played, the ones in this trick included, and the card turned up. */
  gone: number[];
  bids: number[];
  taken: number[];
  /** Tricks still to finish, this one included. */
  left: number;
  /** The trick so far. `best` is who is winning it, with the card `top`. */
  count: number;
  led: number;
  top: number;
  best: number;
};

// What follows runs thousands of times for one decision, so it is written plainly: QuickJS is slow at destructuring and at callbacks.
const beats = (t: Table, card: number, top: number) => (suitOf(card) === suitOf(top) ? card > top : suitOf(card) === t.trump);

/** How well a hand that takes about `mean` tricks, give or take, fits taking exactly `want`. */
const fit = (want: number, mean: number, spread: number) => Math.exp((-(want - mean) * (want - mean)) / (2 * spread + 0.5)) / Math.sqrt(spread + 0.25);

/** What one seat can tell from its own hand and the cards played: how likely each unseen card is to be held against it. */
type Odds = { out: number[]; clear: number[]; ruff: number[] };
function oddsFor(t: Table, at: number): Odds {
  const h = t.hands;
  const out = [0, 0, 0, 0];
  let unseen = 0;
  for (let s = 0; s < 4; s++) {
    out[s] = 0x1fff & ~t.gone[s] & ~h[at + s];
    unseen += size(out[s]);
  }
  // `clear[k]` is the chance that one rival holds none of k given cards.
  const miss = 1 - t.left / Math.max(unseen, t.left);
  const clear = [1];
  for (let k = 1; k < 14; k++) clear.push(clear[k - 1] * miss);
  // `ruff[s]` is the chance that a rival is out of suit s and holds a trump.
  const ruffs = 1 - clear[size(out[t.trump])];
  const ruff = [0, 0, 0, 0];
  for (let s = 0; s < 4; s++) if (s !== t.trump) ruff[s] = clear[size(out[s])] * ruffs;
  return { out, clear, ruff };
}

/** The chance that a card kept in hand takes a trick later on. */
function later(t: Table, odds: Odds, card: number, led: number): number {
  const s = suitOf(card);
  const safe = odds.clear[size(odds.out[s] >> ((card % 13) + 1))];
  // A low trump still wins by ruffing, or once the higher ones have gone.
  if (s === t.trump) return 1 - (1 - Math.pow(safe, t.n - 1)) * OVERTRUMPED;
  // A side card wins only when its suit is led.
  return Math.pow(safe * (1 - odds.ruff[s]), t.n - 1) * led;
}

/** How many tricks a seat should aim to take from here on. */
function aim(t: Table, seat: number): number {
  const need = t.bids[seat] - t.taken[seat];
  if (need >= 0 && need <= t.left) return need;
  // The bid is lost. Under some scoring that still leaves something to play for.
  if (t.scoring === 'tricks') return t.left;
  if (t.scoring === 'misses') return need < 0 ? 0 : t.left;
  // Otherwise spoil the others' bids: take tricks if they want them all, and leave them tricks if they don't.
  let wanted = 0;
  for (let s = 0; s < t.n; s++) if (s !== seat) wanted += Math.max(0, t.bids[s] - t.taken[s]);
  return wanted >= t.left ? t.left : 0;
}

/** The card `seat` plays by card sense. It reads its own hand, the cards played and the bids, and no other hand. */
function sense(t: Table, seat: number): number {
  const h = t.hands;
  const at = seat * 4;
  const mustFollow = t.count > 0 && h[at + t.led] !== 0;
  // A card that must be played needs no thought.
  if (mustFollow && !(h[at + t.led] & (h[at + t.led] - 1))) return t.led * 13 + high(h[at + t.led]);
  if (t.left === 1) for (let s = 0; s < 4; s++) if (h[at + s]) return s * 13 + high(h[at + s]);
  const odds = oddsFor(t, at);
  const out = odds.out;
  const clear = odds.clear;
  const behind = t.n - 1 - t.count;
  const ledLater = 1 - Math.pow(NOT_LED, t.left - 1);
  const want = aim(t, seat);
  // Each card held, and the chance that keeping it brings in a trick later.
  const cards: number[] = [];
  const keep: number[] = [];
  let mean = 0;
  let spread = 0;
  for (let s = 0; s < 4; s++) {
    for (let m = h[at + s]; m; m &= m - 1) {
      const card = s * 13 + high(m & -m);
      const p = later(t, odds, card, ledLater);
      cards.push(card);
      keep.push(p);
      mean += p;
      spread += p * (1 - p);
    }
  }
  // Play the card that leaves the hand likeliest to end on its bid, whether that card wins or loses.
  let best = -1;
  let bestFit = -1;
  for (let i = 0; i < cards.length; i++) {
    const card = cards[i];
    const s = suitOf(card);
    if (mustFollow && s !== t.led) continue;
    // The chance that it wins this trick, with `behind` still to play.
    let wins = 0;
    if (t.count === 0 || beats(t, card, t.top)) {
      const over = 1 - clear[size(out[s] >> ((card % 13) + 1))];
      const led = t.count ? t.led : s;
      const beaten = s === t.trump && led !== s ? clear[size(out[led])] * over : over + (1 - over) * odds.ruff[s];
      wins = Math.pow(1 - beaten, behind);
    }
    const p = keep[i];
    const m = mean - p;
    const v = spread - p * (1 - p);
    const f = wins * fit(want - 1, m, v) + (1 - wins) * fit(want, m, v);
    if (f > bestFit) {
      best = card;
      bestFit = f;
    }
  }
  return best;
}

function play(t: Table, seat: number, card: number): void {
  const suit = suitOf(card);
  t.hands[seat * 4 + suit] &= ~(1 << (card % 13));
  t.gone[suit] |= 1 << (card % 13);
  if (t.count === 0) t.led = suit;
  if (t.count === 0 || beats(t, card, t.top)) {
    t.top = card;
    t.best = seat;
  }
  t.count++;
}

/** Ends a full trick and returns who took it. */
function endTrick(t: Table): number {
  t.taken[t.best]++;
  t.left--;
  t.count = 0;
  return t.best;
}

/** Plays the hand out by card sense from `seat`'s turn and returns the tricks each seat ends it with. */
function playOut(t: Table, seat: number, first: number): number[] {
  for (let next = first; t.left > 0; next = -1) {
    play(t, seat, next >= 0 ? next : sense(t, seat));
    seat = t.count < t.n ? (seat + 1) % t.n : endTrick(t);
  }
  return t.taken;
}

/** `me`'s chance of winning the match after a hand that ends like this. The more hands to come, the less today's lead decides. */
function worth(v: Seen, before: number[], bids: number[], taken: number[], me: number): number {
  const loose = 1.5 + 8 * Math.sqrt(v.handsLeft);
  const mine = before[me] + points(bids[me], taken[me], v.house.scoring);
  let all = 0;
  for (let s = 0; s < bids.length; s++) all += Math.exp((before[s] + points(bids[s], taken[s], v.house.scoring) - mine) / loose);
  return 1 / all;
}

/** The table before the first card, with only the hands given. */
function newTable(v: Seen, hands: Int32Array, bids: number[]): Table {
  const turned = id(v.turned);
  const gone = [0, 0, 0, 0];
  gone[suitOf(turned)] = 1 << (turned % 13);
  return { n: v.seats.length, trump: suitOf(turned), scoring: v.house.scoring, hands, gone, bids, taken: v.seats.map(() => 0), left: v.size, count: 0, led: 0, top: 0, best: 0 };
}

/** The tricks a seat's hand is likely to take, before any card is played. */
function likely(t: Table, seat: number): { mean: number; spread: number } {
  const at = seat * 4;
  const odds = oddsFor(t, at);
  let mean = 0;
  let spread = 0;
  for (let s = 0; s < 4; s++) {
    for (let m = t.hands[at + s]; m; m &= m - 1) {
      const card = s * 13 + high(m & -m);
      const p = later(t, odds, card, 1 - Math.pow(NOT_LED, t.left));
      mean += p;
      spread += p * (1 - p);
    }
  }
  return { mean, spread };
}

/** The bid that should score best. `said` holds the bids so far, and -1 for each still to come. */
function plainBid(t: Table, seat: number, said: number[], barred: number | null): number {
  let [count, total] = [0, 0];
  for (const b of said) if (b >= 0) (count++, (total += b));
  const { mean: m, spread } = likely(t, seat);
  // When the others want more than their share, tricks are harder to come by, and the other way about.
  const mean = m - TRICKS_CROWDED * (total - (count * t.left) / t.n);
  let [best, bestWorth] = [0, -1];
  for (let b = 0; b <= t.left; b++) {
    const w = b === barred ? -1 : fit(b, mean, spread) * (10 + b);
    if (w > bestWorth) [best, bestWorth] = [b, w];
  }
  return best;
}

/** The bid nobody may make when `total` is bid and one seat is left. */
const barredAfter = (v: Seen, total: number) => (v.house.hook && total <= v.size ? v.size - total : null);

const best = (totals: number[]) => totals.indexOf(Math.max(...totals));
const dealsFor = (cards: number) => Math.min(MOST_DEALS, Math.floor(THOUGHT / (cards + DEALING)));

/** How well imagined hands explain the bids made on them: an unlikely deal counts for little. `start` holds each seat's hand before the first card. */
function belief(v: Seen, start: Int32Array, me: number): number {
  const t = newTable(v, start, []);
  let off = 0;
  v.seats.forEach((s, i) => {
    const bid = v.bids[s];
    if (i === me || bid === null) return;
    const { mean, spread } = likely(t, i);
    off += ((bid - mean) * (bid - mean)) / (2 * spread + 0.6);
  });
  return Math.exp(-off);
}

/** Tries the bids either side of the plain one against imagined deals. */
function thinkBid(v: Seen, me: number, mine: number[], legal: number[], rng: Rng): number {
  const n = v.seats.length;
  const said = v.seats.map((s) => v.bids[s] ?? -1);
  const first = said.filter((b) => b >= 0).length;
  const leader = v.seats.indexOf(v.leader);
  const held = masks(mine);
  const alone = new Int32Array(n * 4);
  alone.set(held, me * 4);
  const plain = plainBid(newTable(v, alone, said), me, said, v.barred);
  const choices = legal.filter((b) => Math.abs(b - plain) <= 1);
  const turned = id(v.turned);
  const unseen = everyCard.filter((c) => c !== turned && !mine.includes(c));
  // The last seat is the stock.
  const room = [...v.seats.map((_, i) => (i === me ? 0 : v.size)), unseen.length - v.size * (n - 1)];
  const before = v.seats.map((s) => v.scores[s]);
  const totals = choices.map(() => 0);
  for (let d = dealsFor(choices.length * v.size * n); d > 0; d--) {
    const dealt = Int32Array.from(tricks.dealUnseen(unseen, room, () => true, rng).slice(0, n).flatMap(masks));
    dealt.set(held, me * 4);
    const weight = belief(v, dealt, me);
    choices.forEach((b, i) => {
      const bids = [...said];
      bids[me] = b;
      const t = newTable(v, new Int32Array(dealt), bids);
      // Those still to bid are taken to bid plainly on the hands imagined for them.
      for (let k = first + 1; k < n; k++) {
        const s = (leader + k) % n;
        bids[s] = plainBid(t, s, bids, k === n - 1 ? barredAfter(v, bids.reduce((sum, x) => sum + Math.max(0, x), 0)) : null);
      }
      totals[i] += weight * worth(v, before, bids, playOut(t, leader, -1), me);
    });
  }
  return choices[best(totals)];
}

/** The table as `me` sees it: every hand but its own is empty. `isOut` marks the suits each seat has failed to follow, and `shown` holds the cards
 * it has played. */
function tableOf(v: Seen, me: number, mine: number[]): { table: Table; isOut: boolean[]; shown: Int32Array } {
  const isOut: boolean[] = Array((v.seats.length + 1) * 4).fill(false);
  const shown = new Int32Array(v.seats.length * 4);
  const t = newTable(v, new Int32Array(v.seats.length * 4), v.seats.map((s) => v.bids[s] ?? 0));
  for (const cards of [...v.tricks, v.trick]) {
    for (const { seat, card } of cards) {
      const [s, c] = [v.seats.indexOf(seat), id(card)];
      play(t, s, c);
      shown[s * 4 + suitOf(c)] |= 1 << (c % 13);
      if (suitOf(c) !== t.led) isOut[s * 4 + t.led] = true;
    }
    if (t.count === t.n) endTrick(t);
  }
  t.hands.set(masks(mine), me * 4);
  return { table: t, isOut, shown };
}

function thinkPlay(v: Seen, me: number, mine: number[], legal: number[], rng: Rng): number {
  const { table, isOut, shown } = tableOf(v, me, mine);
  const unseen = everyCard.filter((c) => !mine.includes(c) && !(table.gone[suitOf(c)] & (1 << (c % 13))));
  const room = v.seats.map((s, i) => (i === me ? 0 : v.handSizes[s]));
  const inHands = room.reduce((sum, r) => sum + r, 0);
  // The last seat is the stock.
  room.push(unseen.length - inHands);
  const before = v.seats.map((s) => v.scores[s]);
  const held = masks(mine);
  const totals = legal.map(() => 0);
  for (let d = dealsFor(legal.length * (inHands + mine.length)); d > 0; d--) {
    const deal = Int32Array.from(tricks.dealUnseen(unseen, room, (s, c) => !isOut[s * 4 + suitOf(c)], rng).slice(0, table.n).flatMap(masks));
    deal.set(held, me * 4);
    const weight = belief(v, deal.map((m, i) => m | shown[i]), me);
    legal.forEach((card, i) => {
      const t = { ...table, hands: new Int32Array(deal), gone: [...table.gone], taken: [...table.taken] };
      totals[i] += weight * worth(v, before, table.bids, playOut(t, me, card), me);
    });
  }
  return legal[best(totals)];
}

/** A move for `seat` from what it can see. `legal` is what it may do now. */
export function chooseMove(v: Seen, seat: string, legal: Move[], rng: Rng, difficulty: BotDifficulty): Move {
  const me = v.seats.indexOf(seat);
  const mine = v.hand.map(id);
  if (legal.length === 1) return legal[0];
  if (v.phase === 'bid') {
    const bids = legal.flatMap((m) => (m.kind === 'bid' ? [m.tricks] : []));
    if (difficulty === 'hard') return { kind: 'bid', tricks: thinkBid(v, me, mine, bids, rng) };
    const said = v.seats.map((s) => v.bids[s] ?? -1);
    const { table } = tableOf(v, me, mine);
    const plain = plainBid(table, me, said, v.barred);
    // Easy misjudges about one hand in three.
    const slip = difficulty === 'easy' && rng.next() < 0.3 ? (rng.next() < 0.6 ? 1 : -1) : 0;
    return { kind: 'bid', tricks: bids.includes(plain + slip) ? plain + slip : plain };
  }
  if (difficulty === 'easy' && rng.next() < 0.25) return legal[rng.int(legal.length)];
  const cards = legal.flatMap((m) => (m.kind === 'play' ? [id(m.card)] : []));
  const card = difficulty === 'hard' ? thinkPlay(v, me, mine, cards, rng) : sense(tableOf(v, me, mine).table, me);
  // Card sense knows the rules, and this makes sure: a bot never sends a card it may not play.
  return { kind: 'play', card: nameOf(cards.includes(card) ? card : cards[0]) };
}
