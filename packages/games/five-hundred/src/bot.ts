// The 500 bots. They are handed what their seat may see and nothing else: this file never touches the rules' state. Partners work together only
// through what everyone sees: the bids, and the cards played.
// easy: normal's play with slips. normal: adds up what its cards are worth to bid, then plays by card sense. hard: deals the unseen cards out
// many ways that fit what has been bid and played, plays each choice on, and takes the one worth most.
import type { BotDifficulty, Rng } from '@boardgamecommons/core';
import { playingCards, tricks, type Play } from '@boardgamecommons/tabletop';
import type { Move, View } from './index.ts';
import { OPEN_MISERE, TARGET, TRICK, bidPoints, bidValue, isMisere, levelOf, made, trumpOf } from './score.ts';

/** What a bot is given: its own seat's view, and this hand's finished tricks, each in play order. */
export type Seen = View & { tricks: Play[][] };

// A card is suit * 16 + rank, where a rank runs from 0 for a two to 12 for an ace, then the left bower, the right bower and the joker. The bowers
// and the joker are counted in the trump suit. Without trumps a loose joker is alone in a fifth suit, which beats the rest as trumps do. A hand is
// a mask of ranks for each suit, so a deal can be played out in a few microseconds.
const NONE = 4;
const JOKER = 15;
const LOOSE = NONE * 16 + JOKER;
const SUITS = [0, 1, 2, 3];
const ACE = 12;
const suitNo = (s: string) => (playingCards.suits as readonly string[]).indexOf(s);
const codeOf = (card: string, trump: number, jokerSuit: number): number => {
  if (card === playingCards.joker) return (trump < NONE ? trump : jokerSuit) * 16 + JOKER;
  const [s, r] = [suitNo(playingCards.suit(card)), playingCards.rank(card)];
  if (trump < NONE && r === 9) {
    if (s === trump) return trump * 16 + 14;
    // Clubs and spades are 0 and 2, diamonds and hearts 1 and 3.
    if (s === (trump + 2) % 4) return trump * 16 + 13;
  }
  return s * 16 + r;
};
const high = (mask: number) => 31 - Math.clz32(mask);
const low = (mask: number) => high(mask & -mask);
const size = (mask: number) => {
  let n = 0;
  for (let m = mask; m; m &= m - 1) n++;
  return n;
};
const masksOf = (cards: readonly string[], trump: number, jokerSuit = NONE): number[] => {
  const out = [0, 0, 0, 0, 0];
  for (const c of cards) {
    const code = codeOf(c, trump, jokerSuit);
    out[code >> 4] |= 1 << (code & 15);
  }
  return out;
};
const PACKS: Record<number, string[]> = {
  3: playingCards.pack({ from: '7', jokers: 1 }),
  4: playingCards.pack({ from: { C: '5', S: '5', D: '4', H: '4' }, jokers: 1 }),
};
const FULL = new Map<number, number[]>();
/** Every card of the pack, as masks. */
function full(players: number, trump: number, jokerSuit: number): number[] {
  const key = players * 100 + trump * 10 + jokerSuit;
  let m = FULL.get(key);
  if (!m) FULL.set(key, (m = masksOf(PACKS[players], trump, jokerSuit)));
  return m;
}

type Table = {
  /** Five suits for each seat. */
  hands: number[];
  /** Cards already played, by suit, the ones in this trick included. */
  gone: number[];
  full: number[];
  players: number;
  trump: number;
  misere: boolean;
  /** Everyone sees the bidder's cards once the first trick of an open misere is over. */
  open: boolean;
  bidder: number;
  /** The seat sitting out, or -1. */
  out: number;
  /** How many tricks the bidder's side has, and how many are over. */
  taken: number;
  done: number;
  /** Suits that have been led, a bit for each. */
  ledBefore: number;
  /** The trick so far. `best` is who is winning it, with the card `top`. */
  count: number;
  led: number;
  top: number;
  best: number;
};

const friends = (t: Table, a: number, b: number) => a === b || (t.players === 4 ? (a + b) % 2 === 0 : a !== t.bidder && b !== t.bidder);
const after = (t: Table, seat: number) => {
  const s = (seat + 1) % t.players;
  return s === t.out ? (s + 1) % t.players : s;
};
const inTrick = (t: Table) => (t.out < 0 ? t.players : t.players - 1);
/** A loose joker led as a suit is the card with this added, once for each suit after clubs. */
const AS = 256;
const loose = (t: Table, h: readonly number[], at: number) => t.trump === NONE && h[at + NONE] !== 0;
const above = (mask: number, rank: number) => mask & ~((2 << rank) - 1);

/** The card `seat` plays by card sense. It reads its own hand, the cards played and the bid, and no other hand. */
function sense(t: Table, seat: number): number {
  return t.misere ? (seat === t.bidder ? duck(t, seat) : trap(t, seat)) : contest(t, seat);
}

/** The suit a loose joker is best led as: the longest held that may still be named. -1 when there is none. */
function jokerLead(t: Table, h: readonly number[], at: number): number {
  let [best, bestKey] = [-1, -1];
  for (const s of SUITS) {
    if (t.ledBefore & (1 << s)) continue;
    const key = size(h[at + s]);
    if (key > bestKey) [best, bestKey] = [s, key];
  }
  return best;
}

function contest(t: Table, seat: number): number {
  const { hands: h, trump } = t;
  const at = seat * 5;
  const calling = friends(t, seat, t.bidder);
  const unseen = (s: number) => t.full[s] & ~t.gone[s] & ~h[at + s];
  /** Nothing still out can beat this card in its suit. */
  const boss = (s: number, rank: number) => above(unseen(s), rank) === 0;
  const trumps = trump < NONE ? h[at + trump] : 0;

  if (t.count === 0) {
    const out = trump < NONE ? unseen(trump) : 0;
    // The bidder's side draws trumps while the others may hold some.
    if (calling && trumps && out && (boss(trump, high(trumps)) || size(trumps) > 2 || seat !== t.bidder)) return trump * 16 + (boss(trump, high(trumps)) || high(trumps) >= ACE || seat !== t.bidder ? high(trumps) : low(trumps));
    let [best, bestKey] = [-1, -Infinity];
    for (const s of SUITS) {
      const held = h[at + s];
      if (s === trump || !held) continue;
      const top = high(held);
      const n = size(held);
      const left = size(unseen(s));
      let key: number;
      let card = top;
      // A sure card goes first: with trumps about, from the suit the others are likeliest to follow, and without, from the longest.
      if (boss(s, top)) key = 40 + (trump === NONE ? n * 3 : left);
      else if (trump === NONE) [key, card] = [n * 2 + top * 0.1, size(above(unseen(s), top)) === 1 && n > 2 ? top : low(held)];
      else [key, card] = [(trumps ? -3 * n : 0) + top * 0.4, top === 11 && n > 1 ? low(held) : top];
      if (key > bestKey) [best, bestKey] = [s * 16 + card, key];
    }
    if (bestKey < 40 && loose(t, h, at)) {
      const as = jokerLead(t, h, at);
      if (best < 0) return LOOSE;
      if (as >= 0 && size(h[at + as]) > 1) return LOOSE + AS * (as + 1);
    }
    if (best >= 0 && (bestKey >= 40 || !trumps || !boss(trump, high(trumps)))) return best;
    return trumps ? trump * 16 + high(trumps) : best >= 0 ? best : LOOSE;
  }

  const last = t.count === inTrick(t) - 1;
  const mine = h[at + t.led];
  const topSuit = t.top >> 4;
  const topRank = t.top & 15;
  const ruff = trump < NONE ? trump : NONE;
  const winSuit = mine ? t.led : ruff;
  const winners = mine ? (topSuit === t.led ? above(mine, topRank) : 0) : topSuit === ruff ? above(h[at + ruff], topRank) : h[at + ruff];
  const withMate = friends(t, seat, t.best);
  const giveUp = () => (mine ? t.led * 16 + low(mine) : throwaway(t, seat));
  const topIsBoss = topSuit === ruff ? above(unseen(ruff), topRank) === 0 : boss(topSuit, topRank);
  if (!winners || (withMate && (last || topIsBoss || (!mine && topRank >= 10)))) return giveUp();
  if (last || !mine) return winSuit * 16 + low(winners);
  const top = high(winners);
  if (boss(winSuit, top)) return winSuit * 16 + top;
  // Second to play stays low, and the last of a side to play goes high.
  if (withMate || t.count === 1) return giveUp();
  return winSuit * 16 + top;
}

/** The least useful card to throw when there is nothing to follow with: the lowest, sparing a king or queen its guard. */
function throwaway(t: Table, seat: number): number {
  const { hands: h, trump } = t;
  const at = seat * 5;
  const ruffs = trump < NONE && h[at + trump] !== 0;
  let [best, bestKey] = [-1, Infinity];
  for (const s of SUITS) {
    const held = h[at + s];
    if (s === trump || !held) continue;
    const [c, n, top] = [low(held), size(held), high(held)];
    const unseen = t.full[s] & ~t.gone[s] & ~held;
    const beaten = size(above(unseen, top));
    const key = c + (n === 1 && ruffs ? -2 : 0) + (beaten === 0 && n === 1 ? 14 : beaten > 0 && beaten < n && n <= beaten + 1 ? 5 : 0) - (trump === NONE ? n * 0.6 : 0);
    if (key < bestKey) [best, bestKey] = [s * 16 + c, key];
  }
  if (best >= 0) return best;
  return trump < NONE && h[at + trump] ? trump * 16 + low(h[at + trump]) : LOOSE;
}

/** A misere bidder's card: lose this trick, and be rid of whatever would win a later one. */
function duck(t: Table, seat: number): number {
  const h = t.hands;
  const at = seat * 5;
  const unseen = (s: number) => t.full[s] & ~t.gone[s] & ~h[at + s];
  if (t.count === 0) {
    let [best, bestKey] = [-1, -Infinity];
    for (const s of SUITS) {
      const held = h[at + s];
      if (!held) continue;
      const c = low(held);
      const over = size(above(unseen(s), c));
      // Somebody must be able to beat it, and the more that can the better.
      const key = over * 2 - c * 0.3 - (over ? 0 : 50);
      if (key > bestKey) [best, bestKey] = [s * 16 + c, key];
    }
    return best >= 0 ? best : LOOSE;
  }
  const mine = h[at + t.led];
  if (mine) {
    if (t.top >> 4 !== t.led) return t.led * 16 + high(mine);
    const under = mine & ((1 << (t.top & 15)) - 1);
    return t.led * 16 + (under ? high(under) : low(mine));
  }
  if (h[at + NONE]) return LOOSE;
  let [best, bestKey] = [-1, -Infinity];
  for (const s of SUITS) {
    const held = h[at + s];
    if (!held) continue;
    const key = risk(held, unseen(s)) * 10 + high(held);
    if (key > bestKey) [best, bestKey] = [s * 16 + high(held), key];
  }
  return best;
}

/** A card against a misere: stay under the bidder, and be rid of high cards when it costs nothing. */
function trap(t: Table, seat: number): number {
  const h = t.hands;
  const at = seat * 5;
  if (t.count === 0) {
    let [best, bestKey] = [-1, -Infinity];
    for (const s of SUITS) {
      const held = h[at + s];
      if (!held) continue;
      const c = low(held);
      const unseen = t.full[s] & ~t.gone[s] & ~held;
      const theirs = t.open && t.done ? h[t.bidder * 5 + s] : -1;
      // The bidder must hold something in the suit that can't get under this card. In an open misere everyone sees whether they do.
      const key = theirs === 0 ? -60 - c : theirs > 0 ? (low(theirs) > c ? 60 - size(unseen & ~theirs & above(-1, low(theirs))) * 3 : size(theirs & ((1 << c) - 1)) * -4 - c * 0.2) : size(above(unseen, c)) * (size(unseen) ? 1 : 0) - size(unseen & ((1 << c) - 1)) * 2 - c * 0.2;
      if (key > bestKey) [best, bestKey] = [s * 16 + c, key];
    }
    if (best >= 0) return best;
    const as = jokerLead(t, h, at);
    return as < 0 ? LOOSE : size(t.full[as]) ? LOOSE + (h[at + 0] || h[at + 1] || h[at + 2] || h[at + 3] ? AS * (as + 1) : 0) : LOOSE;
  }
  const mine = h[at + t.led];
  if (!mine && h[at + NONE]) return LOOSE;
  // The bidder has played once the trick has come round past them.
  let played = false;
  for (let s = seat, k = 0; k < t.count; k++) {
    s = (s + t.players - 1) % t.players;
    if (s === t.out) s = (s + t.players - 1) % t.players;
    if (s === t.bidder) played = true;
  }
  if (mine) {
    if (t.top >> 4 !== t.led || (played && t.best !== t.bidder)) return t.led * 16 + high(mine);
    const under = mine & ((1 << (t.top & 15)) - 1);
    return t.led * 16 + (under ? high(under) : played ? high(mine) : low(mine));
  }
  let best = -1;
  for (const s of SUITS) if (h[at + s] && (best < 0 || high(h[at + s]) > (best & 15))) best = s * 16 + high(h[at + s]);
  return best;
}

/** How likely the cards held in one suit are to win a trick nobody wants: how far each lies above the low cards the others may still play under it. */
function risk(held: number, unseen: number): number {
  let [sum, i] = [0, 0];
  for (let m = held; m; m &= m - 1, i++) {
    const c = low(m);
    const under = size(unseen & ((1 << c) - 1));
    const over = size(above(unseen, c));
    // The nth lowest card is safe while the others must have played n low cards to get to it.
    if (over + under > 0) sum += Math.max(0, under - i * 1.6) / (over + under);
  }
  return sum;
}

function play(t: Table, seat: number, choice: number): void {
  const card = choice & 255;
  const [s, r] = [card >> 4, card & 15];
  t.hands[seat * 5 + s] &= ~(1 << r);
  t.gone[s] |= 1 << r;
  if (t.count === 0) {
    t.led = choice >= AS ? (choice >> 8) - 1 : s;
    t.ledBefore |= 1 << t.led;
    [t.top, t.best] = [card, seat];
  } else if (s === t.top >> 4 ? r > (t.top & 15) : s === t.trump) [t.top, t.best] = [card, seat];
  t.count++;
}

/** Closes a full trick and says who plays next. */
function next(t: Table, seat: number): number {
  if (t.count < inTrick(t)) return after(t, seat);
  if (friends(t, t.best, t.bidder)) t.taken++;
  t.done++;
  t.count = 0;
  return t.best;
}

/** Plays the hand out by card sense from `seat`'s turn. Returns the tricks the bidder's side ends it with. */
function playOut(t: Table, seat: number, first = -1): number {
  if (first >= 0) {
    play(t, seat, first);
    seat = next(t, seat);
  }
  while (t.done < 10 && !(t.misere && t.taken)) {
    play(t, seat, sense(t, seat));
    seat = next(t, seat);
  }
  return t.taken;
}

/** By trump, from the two (which no pack has) up to the ace, then the left bower, the right bower and the joker. */
const TRUMP_WORTH = [0, 0, 0.58, 0.58, 0.58, 0.6, 0.62, 0.62, 0.64, 0, 0.7, 0.77, 0.88, 0.98, 1.17, 1.36];

/** From the worth of a hand before the kitty to the tricks its side will take, as measured over many deals: a start, and so much for each trick
 * it is worth. The first is with trumps and the second without. */
const TRICKS_FOR: Record<number, readonly (readonly [number, number])[]> = { 3: [[-0.4, 1.27], [1, 1.36]], 4: [[2.85, 0.86], [3.75, 0.94]] };

/** What a hand of ten is worth in tricks with this suit as trumps, or with none. */
function strength(h: readonly number[], trump: number): number {
  let n = 0;
  if (trump < NONE) for (let m = h[trump]; m; m &= m - 1) n += TRUMP_WORTH[low(m)];
  else n += h[NONE] ? 1.2 : 0;
  const ruffs = trump < NONE ? size(h[trump]) : 0;
  for (const s of SUITS) {
    if (s === trump) continue;
    const held = h[s];
    const count = size(held);
    const [a, k, q] = [(held >> ACE) & 1, (held >> 11) & 1, (held >> 10) & 1];
    if (trump < NONE) {
      n += a * 0.65 + (k ? (a ? 0.62 : count > 1 ? 0.42 : 0.04) : 0) + (q && count > 2 ? 0.12 : 0);
      if (ruffs > 2) n += count === 0 ? 0.44 : count === 1 ? 0.18 : 0;
    } else {
      n += a * 0.77 + (k ? (a ? 0.8 : count > 1 ? 0.46 : 0.12) : 0) + (q && count > 2 ? (a && k ? 0.76 : 0.17) : 0);
      // Low cards of a long suit win once the high ones have gone.
      if (count > 4 && a + k + q > 1) n += (count - 4) * 0.5;
    }
  }
  return n;
}

/** How dangerous a hand is in a misere. */
function danger(h: readonly number[], all: readonly number[]): number {
  let n = h[NONE] ? 3 : 0;
  for (const s of SUITS) n += risk(h[s], all[s] & ~h[s]);
  return n;
}

/** Takes three cards out of a hand of thirteen, one at a time: each time the one that leaves the best hand behind. Returns their codes. */
function layAway(h: number[], trump: number, misere: boolean, all: readonly number[]): number[] {
  const out: number[] = [];
  for (let k = 0; k < 3; k++) {
    let [best, bestWorth] = [-1, -Infinity];
    for (let s = 0; s < 5; s++) {
      if (!h[s]) continue;
      // Only the ends of a suit are worth trying: the lowest for tricks, and the highest to lose them.
      const r = misere ? high(h[s]) : low(h[s]);
      h[s] &= ~(1 << r);
      const worth = misere ? -danger(h, all) : strength(h, trump) - r * 0.004 - (s === trump ? 0.3 : 0);
      h[s] |= 1 << r;
      if (worth > bestWorth) [best, bestWorth] = [s * 16 + r, worth];
    }
    h[best >> 4] &= ~(1 << (best & 15));
    out.push(best);
  }
  return out;
}

/** The number of the suit a bid makes trumps. */
const strainOf = (bid: string) => {
  const t = trumpOf(bid);
  return t === null ? NONE : suitNo(t);
};

/** What winning the game is worth, on the scale of the points that lead to it. */
const GAME = 700;
type Stakes = { us: number; them: number };
const stakes = (v: Seen, seat: string): Stakes => {
  const side = v.sides[seat];
  return { us: v.scores[side], them: Math.max(...Object.keys(v.scores).filter((s) => s !== side).map((s) => v.scores[s])) };
};
/** What a bid is worth to the side at `score` that made it, when it ends in `points`. */
const swing = (points: number, score: number) => (points > 0 && score + points >= TARGET ? GAME : points < 0 && score + points <= -TARGET ? -GAME : points);

/** How sure a side is of `bid` when it expects `mean` tricks, give or take a few. */
const SPREAD = 0.9;
const chanceOf = (level: number, mean: number) => 1 / (1 + Math.exp((level - 0.5 - mean) / SPREAD));

/** What it is worth to leave the bid that stands where it is. */
function passWorth(v: Seen, seat: string, st: Stakes): number {
  const top = v.calls.findLast((c) => c.call !== 'pass');
  if (!top) return 0;
  const ours = v.sides[top.seat] === v.sides[seat];
  const value = bidValue(top.call);
  return ours ? 0.4 * swing(value, st.us) : -0.35 * swing(value, st.them);
}

/** Bids by adding up the hand. `luck` is how far easy misjudges it. */
function sayByCount(v: Seen, seat: string, legal: readonly Move[], luck: number): Move {
  const calls = legal.flatMap((m) => (m.kind === 'call' ? [m.call] : []));
  const st = stakes(v, seat);
  const players = v.seats.length;
  const mean = SUITS.concat(NONE).map((trump) => expect(v, seat, trump) + luck);
  let [best, bestWorth] = ['pass', passWorth(v, seat, st) + MARGIN];
  for (const call of calls) {
    if (call === 'pass') continue;
    const p = isMisere(call) ? 1 / (1 + Math.exp((danger(masksOf(v.hand, NONE), full(players, NONE, NONE)) - DANGER) * 4)) * (call === OPEN_MISERE ? 0.8 : 1) : chanceOf(levelOf(call), mean[strainOf(call)]);
    const worth = p * swing(bidValue(call), st.us) + (1 - p) * swing(-bidValue(call), st.us);
    if (worth > bestWorth) [best, bestWorth] = [call, worth];
  }
  return { kind: 'call', call: best };
}
/** A misere is an even bet at this much danger, before the kitty. */
const DANGER = 0.75;
/** How much better than a pass a bid must look. */
const MARGIN = 5;

/** The tricks `seat` expects with this suit as trumps, from its own hand and what its partner has bid. */
function expect(v: Seen, seat: string, trump: number): number {
  const mate = v.seats.length === 4 ? v.seats[(v.seats.indexOf(seat) + 2) % 4] : null;
  const said = v.calls.findLast((c) => c.seat === mate && c.call !== 'pass' && !isMisere(c.call));
  const passed = v.calls.some((c) => c.seat === mate && c.call === 'pass');
  const [start, each] = TRICKS_FOR[v.seats.length][trump === NONE ? 1 : 0];
  return start + each * strength(masksOf(v.hand, trump), trump) + (said ? (strainOf(said.call) === trump ? 1.2 : 0.4) : passed ? -0.3 : 0);
}

/** The table as `me` sees it: every hand but its own is empty. */
function tableOf(v: Seen, me: number): { table: Table; isOut: number[]; code: (card: string) => number } {
  const seat = (s: string) => v.seats.indexOf(s);
  const players = v.seats.length;
  const trump = v.trump === null ? NONE : suitNo(v.trump);
  const jokerSuit = v.jokerSuit === null ? NONE : suitNo(v.jokerSuit);
  const code = (card: string) => codeOf(card, trump, jokerSuit);
  const t: Table = {
    hands: Array(players * 5).fill(0), gone: [0, 0, 0, 0, 0], full: full(players, trump, jokerSuit), players, trump, misere: isMisere(v.bid!), open: v.bid === OPEN_MISERE, bidder: seat(v.bidder!),
    out: v.out ? seat(v.out) : -1, taken: 0, done: 0, ledBefore: 0, count: 0, led: 0, top: 0, best: me,
  };
  /** The suits a seat has failed to follow, a bit for each. */
  const isOut = Array(players).fill(0) as number[];
  for (const cards of [...v.tricks, v.trick]) {
    for (const p of cards) {
      const c = code(p.card);
      play(t, seat(p.seat), c + (c === LOOSE && t.count === 0 && cards === v.trick && v.ledAs ? AS * (suitNo(v.ledAs) + 1) : 0));
      if (c >> 4 !== t.led) isOut[seat(p.seat)] |= 1 << t.led;
    }
    if (cards !== v.trick) next(t, me);
  }
  // Which suit a joker was led as is on record, and not in the trick itself.
  t.ledBefore = v.suitsLed.reduce((m, s) => m | (1 << suitNo(s)), 0);
  if (v.phase === 'play') masksOf(v.hand, trump, jokerSuit).forEach((m, s) => (t.hands[me * 5 + s] = m));
  return { table: t, isOut, code };
}

/** How many deals are tried for the one that fits the bidding best. */
const TRIES = 3;

/** Deals the cards `me` can't see out to the other hands, and what was laid away. Each deal is the masks of every hand. */
function imagine(v: Seen, me: number, rng: Rng, { table, isOut, code }: ReturnType<typeof tableOf>): () => number[] {
  const known = new Set([...v.hand, ...v.laid, ...v.tricks.flat().map((p) => p.card), ...v.trick.map((p) => p.card), ...(v.shown ?? [])]);
  const unseen = PACKS[table.players].filter((c) => !known.has(c)).map(code);
  const open = v.shown !== null && table.bidder !== me;
  const room = [...v.seats.map((s, i) => (i === me || (open && i === table.bidder) ? 0 : v.handSizes[s])), v.laid.length ? 0 : 3];
  const LAID = table.players;
  // Nobody lays a trump away for tricks, or a low card in a misere.
  const may = (s: number, c: number) => (s < LAID ? !(isOut[s] & (1 << (c >> 4))) : table.misere ? (c & 15) > 5 : c >> 4 !== table.trump && (c & 15) < ACE);
  const wants = v.calls.filter((c) => c.call !== 'pass').map((c) => ({ seat: v.seats.indexOf(c.seat), trump: strainOf(c.call), misere: isMisere(c.call) })).filter((w) => w.seat !== me);
  const gone = new Map<number, number[]>();
  for (const { seat, card } of [...v.tricks.flat(), ...v.trick].map((p) => ({ seat: v.seats.indexOf(p.seat), card: code(p.card) }))) gone.set(seat, [...(gone.get(seat) ?? []), card]);
  const likely = (dealt: number[][]) => {
    let n = 0;
    for (const w of wants) {
      for (const c of [...dealt[w.seat], ...(gone.get(w.seat) ?? [])]) n += w.misere ? -(c & 15) * 0.1 : c >> 4 === w.trump ? 1 : (c & 15) === JOKER ? 1 : (c & 15) === ACE ? 0.4 : 0;
    }
    return n;
  };
  return () => {
    let best: number[][] = [];
    let bestFit = -Infinity;
    for (let k = 0; k < (wants.length ? TRIES : 1); k++) {
      const dealt = tricks.dealUnseen(unseen, room, may, rng);
      const fit = likely(dealt);
      if (fit > bestFit) [best, bestFit] = [dealt, fit];
    }
    const hands = [...table.hands];
    for (let s = 0; s < table.players; s++) for (const c of best[s]) hands[s * 5 + (c >> 4)] |= 1 << (c & 15);
    if (open) for (const c of v.shown!.map(code)) hands[table.bidder * 5 + (c >> 4)] |= 1 << (c & 15);
    return hands;
  };
}

/** Tricks the hard bot plays out for a card, and the most deals it spreads them over. */
const PLAY_TRICKS = 1000;
const PLAY_DEALS = 60;
/** How many points another card must gain to be played instead of the one card sense would play. */
const CLEARLY = 4;
/** Deals it imagines for each way to bid that is worth a thought. */
const BID_DEALS = 24;

/** What a hand that ends with `taken` tricks to the bidder's side is worth to `seat`. */
function worth(v: Seen, seat: string, taken: number): number {
  const bid = v.bid!;
  const st = stakes(v, v.bidder!);
  const points = swing(bidPoints(bid, taken), st.us) - (isMisere(bid) ? 0 : (10 - taken) * TRICK) + (made(bid, taken) ? 1 : 0);
  return v.sides[seat] === v.sides[v.bidder!] ? points : -points;
}

/** One of each run of cards that are as good as each other: nothing still out lies between them. */
function distinct(t: Table, seat: number, choices: readonly number[]): number[] {
  return choices.filter((c) => {
    if (c >= AS) return true;
    const [s, r] = [c >> 4, c & 15];
    const others = t.full[s] & ~t.gone[s] & ~t.hands[seat * 5 + s];
    const nextUp = above(t.hands[seat * 5 + s], r);
    return !nextUp || (others & ((1 << low(nextUp)) - 1) & ~((2 << r) - 1)) !== 0 || !choices.includes(s * 16 + low(nextUp));
  });
}

function thinkCard(v: Seen, me: number, choices: readonly number[], rng: Rng): number {
  const seen = tableOf(v, me);
  const { table } = seen;
  const plain = sense(table, me);
  const tried = distinct(table, me, choices);
  // A card as good as the plain one stands for it.
  if (choices.includes(plain) && !tried.includes(plain)) tried.push(plain);
  if (tried.length === 1) return tried[0];
  const deals = Math.max(4, Math.min(PLAY_DEALS, Math.floor(PLAY_TRICKS / tried.length / (10 - v.tricksDone))));
  const totals = tried.map((c) => (c === plain ? CLEARLY * deals : 0));
  const deal = imagine(v, me, rng, seen);
  for (let k = 0; k < deals; k++) {
    const hands = deal();
    tried.forEach((card, i) => {
      const t = { ...table, hands: [...hands], gone: [...table.gone] };
      totals[i] += worth(v, v.seats[me], playOut(t, me, card));
    });
  }
  return tried[totals.indexOf(Math.max(...totals))];
}

/** Bids by playing imagined deals out in the suits that look best, and as a misere when the hand is low enough. */
function thinkCall(v: Seen, me: number, legal: readonly Move[], rng: Rng): Move {
  const seat = v.seats[me];
  const calls = legal.flatMap((m) => (m.kind === 'call' && m.call !== 'pass' ? [m.call] : []));
  const st = stakes(v, seat);
  const players = v.seats.length;
  const means = SUITS.concat(NONE).map((trump) => ({ trump, mean: expect(v, seat, trump) }));
  const cheapest = (trump: number) => calls.find((c) => !isMisere(c) && strainOf(c) === trump);
  const ways: { trump: number; misere: string | null }[] = means
    .filter(({ trump, mean }) => cheapest(trump) !== undefined && mean > levelOf(cheapest(trump)!) - 1.5)
    .sort((a, b) => b.mean - a.mean)
    .slice(0, 2)
    .map(({ trump }) => ({ trump, misere: null }));
  if (danger(masksOf(v.hand, NONE), full(players, NONE, NONE)) < DANGER * 1.5) ways.push(...calls.filter(isMisere).map((misere) => ({ trump: NONE, misere })));
  let [best, bestWorth] = ['pass', passWorth(v, seat, st) + MARGIN];
  const mine = new Set(v.hand);
  const unseen = PACKS[players].filter((c) => !mine.has(c));
  const room = [...v.seats.map((_, i) => (i === me ? 0 : 10)), 3];
  for (const { trump, misere: named } of ways) {
    const misere = named !== null;
    const all = full(players, trump, NONE);
    const out = misere && players === 4 ? (me + 2) % 4 : -1;
    const counts = Array(11).fill(0) as number[];
    for (let k = 0; k < BID_DEALS; k++) {
      const dealt = fitting(v, me, unseen, room, rng);
      const hands: number[] = [];
      for (let s = 0; s < players; s++) hands.push(...masksOf(s === me ? [...v.hand, ...dealt[players]] : dealt[s], trump));
      const own = hands.slice(me * 5, me * 5 + 5);
      layAway(own, trump, misere, all);
      own.forEach((m, s) => (hands[me * 5 + s] = m));
      const t: Table = { hands, gone: [0, 0, 0, 0, 0], full: all, players, trump, misere, open: named === OPEN_MISERE, bidder: me, out, taken: 0, done: 0, ledBefore: 0, count: 0, led: 0, top: 0, best: me };
      counts[playOut(t, me)]++;
    }
    const mean = counts.reduce((sum, n, taken) => sum + n * taken, 0) / BID_DEALS;
    for (const call of calls) {
      if (misere ? call !== named : isMisere(call) || strainOf(call) !== trump) continue;
      const often = counts.reduce((sum, n, taken) => sum + (made(call, taken) ? n : 0), 0) / BID_DEALS;
      // The others defend better than card sense does.
      const p = misere ? often * 0.85 : often * 0.6 + chanceOf(levelOf(call), mean) * 0.4;
      const value = p * swing(bidPoints(call, misere ? 0 : levelOf(call)), st.us) + (1 - p) * swing(-bidValue(call), st.us);
      if (value > bestWorth) [best, bestWorth] = [call, value];
    }
  }
  return { kind: 'call', call: best };
}

/** A deal of the cards a bidder can't see, the best of a few for what the others have bid. */
function fitting(v: Seen, me: number, unseen: readonly string[], room: readonly number[], rng: Rng): string[][] {
  const wants = v.calls.filter((c) => c.call !== 'pass' && c.seat !== v.seats[me] && !isMisere(c.call));
  let best: string[][] = [];
  let bestFit = -Infinity;
  for (let k = 0; k < (wants.length ? TRIES : 1); k++) {
    const dealt = tricks.dealUnseen(unseen, room, () => true, rng);
    const fit = wants.reduce((n, w) => n + dealt[v.seats.indexOf(w.seat)].filter((c) => c === playingCards.joker || suitNo(playingCards.suit(c)) === strainOf(w.call) || playingCards.rank(c) === ACE).length, 0);
    if (fit > bestFit) [best, bestFit] = [dealt, fit];
  }
  return best;
}

/** The three cards to lay away, as the rules want them: in the order of the hand. */
function lay(v: Seen, difficulty: BotDifficulty, rng: Rng): Move {
  const trump = v.trump === null ? NONE : suitNo(v.trump);
  const misere = isMisere(v.bid!);
  const h = masksOf(v.hand, trump);
  const gone = layAway(h, trump, misere, full(v.seats.length, trump, NONE));
  if (difficulty === 'easy' && rng.next() < 0.5) {
    // A slip: one of the three is some other card, though never the best ones.
    const others = v.hand.filter((c) => !gone.includes(codeOf(c, trump, NONE)) && (codeOf(c, trump, NONE) & 15) < ACE);
    if (others.length) gone[2] = codeOf(others[rng.int(others.length)], trump, NONE);
  }
  return { kind: 'lay', cards: v.hand.filter((c) => gone.includes(codeOf(c, trump, NONE))) as [string, string, string] };
}

/** The suit to give the joker: for tricks the longest, and in a misere the one with the most low cards to play before it. */
function jokerSuitFor(v: Seen, h: readonly number[]): number {
  if (!isMisere(v.bid!)) return -1;
  return SUITS.reduce((a, b) => (size(h[b] & 0x7f) > size(h[a] & 0x7f) ? b : a));
}

/** A move for `seat` from what it can see. `legal` is what it may do now; it is left empty when three cards are to be laid away. */
export function chooseMove(v: Seen, seat: string, legal: Move[], rng: Rng, difficulty: BotDifficulty): Move {
  if (v.phase === 'lay') return lay(v, difficulty, rng);
  if (legal.length === 1) return legal[0];
  const me = v.seats.indexOf(seat);
  if (v.phase === 'bid') {
    if (difficulty === 'hard') return thinkCall(v, me, legal, rng);
    return sayByCount(v, seat, legal, difficulty === 'easy' ? (rng.next() - 0.5) * 3 : 0);
  }
  if (legal.some((m) => m.kind === 'name')) {
    const suit = jokerSuitFor(v, masksOf(v.hand, NONE));
    if (suit >= 0) return { kind: 'name', suit: playingCards.suits[suit] };
  }
  const plays = legal.filter((m) => m.kind === 'play');
  if (difficulty === 'easy' && rng.next() < 0.25) return plays[rng.int(plays.length)];
  const { table, code } = tableOf(v, me);
  const choices = plays.map((m) => code(m.card) + (m.suit ? AS * (suitNo(m.suit) + 1) : 0));
  const pick = difficulty === 'hard' ? thinkCard(v, me, choices, rng) : sense(table, me);
  // Card sense knows the rules, and this makes sure: a bot never sends a card it may not play.
  return plays[Math.max(0, choices.indexOf(pick))];
}
