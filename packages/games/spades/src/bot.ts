// The Spades bots. They are handed what their seat may see and nothing else: this file never touches the rules' state. Partners work together
// only through what everyone sees: the bids, and the cards played.
// easy: normal's play with slips. normal: counts its likely tricks, then plays by card sense. hard: deals the unseen cards out many ways that
// fit what has been played, plays each choice on, and takes the one that leaves its pair furthest ahead.
import type { BotDifficulty, Rng } from '@boardgamecommons/core';
import { playingCards, tricks, type Play } from '@boardgamecommons/tabletop';
import type { House, Move } from './index.ts';
import { sideResult } from './score.ts';

export type Seen = {
  seats: string[];
  house: House;
  phase: 'bid' | 'play' | 'over';
  hand: string[];
  bids: { [seat: string]: number | null };
  trick: Play[];
  /** This hand's finished tricks, each in play order. Every card in them was played face up. */
  tricks: Play[][];
  handSizes: { [seat: string]: number };
  broken: boolean;
  /** This seat's pair, then the other. */
  scores: [number, number];
  bags: [number, number];
};

// A card is suit * 13 + rank, and a hand is four 13-bit rank masks, so a deal can be played out in a few microseconds.
const { number: id, at: nameOf, masks } = playingCards;
const S = 2;
const SIDE_SUITS = [0, 1, 3];
const high = (mask: number) => 31 - Math.clz32(mask);
const low = (mask: number) => high(mask & -mask);
const size = (mask: number) => {
  let n = 0;
  for (let m = mask; m; m &= m - 1) n++;
  return n;
};
const suitOf = (c: number) => Math.floor(c / 13);
const everyCard = Array.from({ length: 52 }, (_, c) => c);

/** Deals the hard bot imagines for each decision. */
const PLAY_DEALS = 20;
const BID_DEALS = 16;

type Table = {
  /** Four suits for each of four seats. */
  hands: Int32Array;
  /** Cards already played, by suit, the ones in this trick included. */
  gone: number[];
  bids: number[];
  taken: number[];
  broken: boolean;
  /** The trick so far. `best` is who is winning it, with the card `top`. */
  count: number;
  led: number;
  top: number;
  best: number;
};

const beats = (card: number, top: number) => (suitOf(card) === suitOf(top) ? card > top : suitOf(card) === S);

/** How many more tricks a seat's pair must take. Zero or less once the bid is made. */
function needs(t: Table, seat: number): number {
  const mate = (seat + 2) % 4;
  return (t.bids[seat] ? t.bids[seat] - t.taken[seat] : 0) + (t.bids[mate] ? t.bids[mate] - t.taken[mate] : 0);
}
const nilOn = (t: Table, seat: number) => t.bids[seat] === 0 && t.taken[seat] === 0;

/** The card `seat` plays by card sense. It reads its own hand, the cards played and the bids, and no other hand. */
function sense(t: Table, seat: number): number {
  const h = t.hands;
  const at = seat * 4;
  const mate = (seat + 2) % 4;
  const [left, right] = [(seat + 1) % 4, (seat + 3) % 4];
  const need = needs(t, seat);
  const theirs = needs(t, left);
  const tricksLeft = 13 - t.taken[0] - t.taken[1] - t.taken[2] - t.taken[3];
  // Worth more tricks: the bid isn't made, or one or two more would break the other pair's.
  const want = need > 0 || (theirs > 0 && theirs >= tricksLeft - 1);
  const own = nilOn(t, seat);
  /** Nothing still out can beat this card in its suit. */
  const boss = (c: number) => {
    const out = 0x1fff & ~t.gone[suitOf(c)] & ~h[at + suitOf(c)];
    return out >> ((c % 13) + 1) === 0;
  };
  const lowest = (spades: boolean) => {
    let best = -1;
    for (const s of spades ? [0, 1, 3, S] : SIDE_SUITS) if (h[at + s] && (best < 0 || low(h[at + s]) < best % 13)) best = s * 13 + low(h[at + s]);
    return best >= 0 ? best : S * 13 + low(h[at + S]);
  };
  const highest = () => {
    let best = -1;
    for (const s of SIDE_SUITS) if (h[at + s] && (best < 0 || high(h[at + s]) > best % 13)) best = s * 13 + high(h[at + s]);
    return best >= 0 ? best : S * 13 + high(h[at + S]);
  };

  if (t.count === 0) {
    const side = SIDE_SUITS.filter((s) => h[at + s]);
    const mayTrump = h[at + S] !== 0 && (t.broken || !side.length);
    if (own) return lowest(mayTrump);
    // A partner's nil is covered from above; a rival's is drawn out from below.
    if (nilOn(t, mate)) return highest();
    if ((nilOn(t, left) || nilOn(t, right)) && need < tricksLeft) return lowest(false);
    if (!want) return lowest(mayTrump);
    for (const s of side) if (boss(s * 13 + high(h[at + s])) && size(t.gone[s]) < 8) return s * 13 + high(h[at + s]);
    if (mayTrump && boss(S * 13 + high(h[at + S]))) return S * 13 + high(h[at + S]);
    // A short suit soon lets it trump.
    let [best, bestKey] = [-1, Infinity];
    for (const s of side) {
      const key = size(h[at + s]) * 4 + low(h[at + s]) * 0.5 + (high(h[at + s]) === 11 ? 5 : 0);
      if (key < bestKey) [best, bestKey] = [s * 13 + low(h[at + s]), key];
    }
    return best >= 0 ? best : S * 13 + low(h[at + S]);
  }

  const last = t.count === 3;
  const mine = h[at + t.led];
  const follow = mine !== 0;
  // The cards that would win the trick as it stands, and in the suit led those that would not.
  const trumped = suitOf(t.top) === S && t.led !== S;
  const above = (mask: number, rank: number) => mask & ~((2 << rank) - 1);
  const winners = follow ? (trumped ? 0 : above(mine, t.top % 13)) : suitOf(t.top) === S ? above(h[at + S], t.top % 13) : h[at + S];
  const winSuit = follow ? t.led : S;
  const losers = follow ? mine & ~winners : 0;
  const withMate = t.best === mate;

  if (own) {
    if (losers) return t.led * 13 + high(losers);
    if (follow) return t.led * 13 + (last ? high(mine) : low(mine));
    // Out of the suit: a spade that is already beaten goes first, then the most dangerous side card.
    const under = h[at + S] & ~winners;
    return under && high(under) > 7 ? S * 13 + high(under) : highest();
  }
  if (withMate && nilOn(t, mate)) return winners ? winSuit * 13 + (last ? low(winners) : high(winners)) : follow ? t.led * 13 + low(mine) : lowest(false);
  // Let a rival's nil win what it is winning.
  if (nilOn(t, t.best) && !withMate && losers) return t.led * 13 + high(losers);

  if (want) {
    const safe = withMate && (last || boss(t.top) && (suitOf(t.top) === S || size(t.gone[t.led]) < 8));
    if (follow) {
      if (!winners || safe) return t.led * 13 + low(mine);
      if (last) return t.led * 13 + low(winners);
      const top = t.led * 13 + high(winners);
      // Second seat stays low unless its card is sure to win; third plays high.
      if (boss(top)) return top;
      return t.count === 1 || withMate ? t.led * 13 + low(mine) : top;
    }
    if (winners && !safe) return S * 13 + low(winners);
    return lowest(false);
  }
  if (follow) {
    if (losers) return t.led * 13 + high(losers);
    return t.led * 13 + (last ? high(mine) : low(mine));
  }
  // Bags cost, so a spade goes only when there is nothing else.
  const under = h[at + S] & ~winners;
  if (SIDE_SUITS.some((s) => h[at + s])) return highest();
  return S * 13 + (under ? high(under) : low(h[at + S]));
}

function play(t: Table, seat: number, card: number): void {
  const suit = suitOf(card);
  t.hands[seat * 4 + suit] &= ~(1 << (card % 13));
  t.gone[suit] |= 1 << (card % 13);
  if (suit === S) t.broken = true;
  if (t.count === 0) [t.led, t.top, t.best] = [suit, card, seat];
  else if (beats(card, t.top)) [t.top, t.best] = [card, seat];
  t.count++;
}

/** Plays the hand out by card sense from `seat`'s turn and returns the tricks each seat ends it with. */
function playOut(t: Table, seat: number, first: number): number[] {
  for (let next = first; ; next = -1) {
    play(t, seat, next >= 0 ? next : sense(t, seat));
    if (t.count < 4) {
      seat = (seat + 1) % 4;
      continue;
    }
    seat = t.best;
    t.taken[seat]++;
    t.count = 0;
    const at = seat * 4;
    if (!(t.hands[at] | t.hands[at + 1] | t.hands[at + 2] | t.hands[at + 3])) return t.taken;
  }
}

/** How far a finished hand leaves `me`'s pair ahead. Each bag carried is a tenth of a penalty to come. */
function worth(v: Seen, bids: number[], taken: number[], me: number): number {
  const pair = (a: number, side: 0 | 1) => {
    const r = sideResult([bids[a], bids[(a + 2) % 4]], [taken[a], taken[(a + 2) % 4]], v.bags[side], v.house.bags);
    const total = v.scores[side] + r.points;
    return { value: r.points - (v.house.bags ? (r.bags - v.bags[side]) * 9 : 0), total };
  };
  const [us, them] = [pair(me, 0), pair((me + 1) % 4, 1)];
  const { target } = v.house;
  const over = us.total !== them.total && (Math.max(us.total, them.total) >= target || Math.min(us.total, them.total) <= -target);
  return us.value - them.value + (over ? (us.total > them.total ? 300 : -300) : 0);
}

/** The tricks a hand is likely to take. */
function likely(held: number[]): number {
  const spades = size(held[S]);
  let n = 0;
  for (const s of SIDE_SUITS) {
    const count = size(held[s]);
    if (held[s] & (1 << 12)) n += count > 6 ? 0.6 : 0.95;
    if (held[s] & (1 << 11)) n += count === 1 ? 0.25 : count > 5 ? 0.4 : 0.7;
    if (held[s] & (1 << 10)) n += count < 3 || count > 5 ? 0.1 : 0.3;
    // A short suit lets a spare spade win.
    if (count < 3 && spades > count) n += [0.9, 0.55, 0.2][count] * Math.min(1, spades / 4);
  }
  // High spades win by themselves, and the fourth and every later one mostly by outlasting the rest.
  const tops = [12, 11, 10, 9].reduce((sum, r, i) => sum + (held[S] & (1 << r) && spades > i ? [1, 0.9, 0.65, 0.35][i] : 0), 0);
  return n + Math.max(tops, tops * 0.75 + Math.max(0, spades - 3) * 0.8);
}

/** Whether a hand looks safe for nil: no high spade, few of them, and low cards to hide under in every suit it has. */
function looksNil(held: number[]): boolean {
  if (size(held[S]) > 3 || (held[S] && high(held[S]) > 8)) return false;
  return SIDE_SUITS.every((s) => !held[s] || low(held[s]) <= 3 || size(held[s]) === 1 && high(held[s]) < 8) && SIDE_SUITS.filter((s) => size(held[s]) < 4 && high(held[s] | 1) > 10).length === 0;
}

function plainBid(v: Seen, held: number[], mate: number | null, already: number): number {
  if (v.house.nil && looksNil(held)) return 0;
  // All four bids together rarely come to more than 13.
  const n = Math.round(likely(held) + 0.25);
  return Math.max(1, Math.min(n, 13 - Math.min(mate ?? 0, 12), Math.max(1, 13 - already)));
}

/** Tries nil and the bids either side of the plain one against imagined deals. */
function thinkBid(v: Seen, me: number, mine: number[], plain: number, rng: Rng): number {
  const said = v.seats.map((s) => v.bids[s]);
  const first = said.filter((b) => b !== null).length;
  const leader = (me - first + 4) % 4;
  const held = masks(mine);
  const guess = Math.max(1, plain);
  const choices = [...new Set([guess - 1, guess, guess + 1, guess + 2])].filter((n) => n >= 1 && n <= 13);
  // Nil is worth a thought only without the top spades.
  if (v.house.nil && high(held[S] | 1) < 11 && size(held[S]) < 5) choices.push(0);
  const unseen = everyCard.filter((c) => !mine.includes(c));
  const room = v.seats.map((_, i) => (i === me ? 0 : 13));
  const totals = choices.map(() => 0);
  for (let d = 0; d < BID_DEALS; d++) {
    const dealt = tricks.dealUnseen(unseen, room, () => true, rng).map((cards, i) => (i === me ? held : masks(cards)));
    choices.forEach((n, i) => {
      const bids: number[] = said.map((b, s) => (s === me ? n : (b ?? -1)));
      // Those still to bid are taken to bid plainly on the hands imagined for them.
      for (let k = first + 1; k < 4; k++) {
        const s = (leader + k) % 4;
        bids[s] = plainBid({ ...v, house: { ...v.house, nil: false } }, dealt[s], bids[(s + 2) % 4], bids.reduce((sum, b) => sum + Math.max(0, b), 0));
      }
      const t: Table = { hands: new Int32Array(dealt.flat()), gone: [0, 0, 0, 0], bids, taken: [0, 0, 0, 0], broken: false, count: 0, led: 0, top: 0, best: leader };
      totals[i] += worth(v, bids, playOut(t, leader, -1), me);
    });
  }
  return choices[totals.indexOf(Math.max(...totals))];
}

/** The table as `me` sees it: every hand but its own is empty. */
function tableOf(v: Seen, me: number, mine: number[]): { table: Table; isOut: boolean[] } {
  const isOut: boolean[] = Array(16).fill(false);
  const t: Table = { hands: new Int32Array(16), gone: [0, 0, 0, 0], bids: v.seats.map((s) => v.bids[s] ?? 0), taken: [0, 0, 0, 0], broken: v.broken, count: 0, led: 0, top: 0, best: me };
  for (const cards of [...v.tricks, v.trick]) {
    for (const { seat, card } of cards) {
      const [s, c] = [v.seats.indexOf(seat), id(card)];
      play(t, s, c);
      if (suitOf(c) !== t.led) isOut[s * 4 + t.led] = true;
    }
    if (t.count === 4) t.taken[t.best]++, (t.count = 0);
  }
  t.broken = v.broken;
  t.hands.set(masks(mine), me * 4);
  return { table: t, isOut };
}

function thinkPlay(v: Seen, me: number, mine: number[], legal: number[], rng: Rng): number {
  const { table, isOut } = tableOf(v, me, mine);
  const unseen = everyCard.filter((c) => !mine.includes(c) && !(table.gone[suitOf(c)] & (1 << (c % 13))));
  const room = v.seats.map((s, i) => (i === me ? 0 : v.handSizes[s]));
  const totals = legal.map(() => 0);
  for (let d = 0; d < PLAY_DEALS; d++) {
    const deal = tricks.dealUnseen(unseen, room, (s, c) => !isOut[s * 4 + suitOf(c)], rng).flatMap(masks);
    masks(mine).forEach((m, s) => (deal[me * 4 + s] = m));
    legal.forEach((card, i) => {
      const t = { ...table, hands: new Int32Array(deal), gone: [...table.gone], taken: [...table.taken] };
      totals[i] += worth(v, table.bids, playOut(t, me, card), me);
    });
  }
  return legal[totals.indexOf(Math.max(...totals))];
}

/** A move for `seat` from what it can see. `legal` is what it may do now. */
export function chooseMove(v: Seen, seat: string, legal: Move[], rng: Rng, difficulty: BotDifficulty): Move {
  const me = v.seats.indexOf(seat);
  const mine = v.hand.map(id);
  if (legal.length === 1) return legal[0];
  if (v.phase === 'bid') {
    const mate = v.bids[v.seats[(me + 2) % 4]];
    const already = v.seats.reduce((n, s) => n + (v.bids[s] ?? 0), 0);
    const plain = plainBid(v, masks(mine), mate, already);
    if (difficulty === 'hard') return { kind: 'bid', tricks: thinkBid(v, me, mine, plain, rng) };
    // Easy misjudges about one hand in three.
    const slip = difficulty === 'easy' && rng.next() < 0.3 ? (rng.next() < 0.6 ? 2 : -1) : 0;
    return { kind: 'bid', tricks: slip ? Math.max(1, Math.min(13, plain + slip)) : plain };
  }
  if (difficulty === 'easy' && rng.next() < 0.25) return legal[rng.int(legal.length)];
  const cards = legal.flatMap((m) => (m.kind === 'play' ? [id(m.card)] : []));
  const card = difficulty === 'hard' ? thinkPlay(v, me, mine, cards, rng) : sense(tableOf(v, me, mine).table, me);
  // Card sense knows the rules, and this makes sure: a bot never sends a card it may not play.
  return { kind: 'play', card: nameOf(cards.includes(card) ? card : cards[0]) };
}
