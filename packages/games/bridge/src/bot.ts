// The bridge bots. They are handed what their seat may see and nothing else: this file never touches the rules' state. Partners work together only
// through what everyone hears and sees: the calls, which follow the one system in system.ts, and the cards played.
// easy: normal's calls with its points miscounted now and then, and plays with slips. normal: bids by the system and plays by card sense. hard: bids
// the same, then deals the unseen cards out many ways that fit what has been bid and played, plays each choice on, and takes the one worth most.
import type { BotDifficulty, Rng } from '@boardgamecommons/core';
import { playingCards, tricks } from '@boardgamecommons/tabletop';
import type { LastTrick, Move, View } from './index.ts';
import { STRAINS, duplicate, levelOf, type Contract } from './score.ts';
import { shapeOf } from './shape.ts';
import { choose, listen, type Known } from './system.ts';

/** What a bot is given: its own seat's view, and this hand's finished tricks, in order. */
export type Seen = View & { played: LastTrick[] };

// A card is suit * 13 + rank, with clubs 0, diamonds 1, hearts 2 and spades 3, and a rank from 0 for a two to 12 for an ace. A hand is a mask of ranks for
// each suit, so a deal can be played out in a few microseconds.
const NONE = 4;
const SUITS = [0, 1, 2, 3];
const FULL = (1 << 13) - 1;
const code = (card: string) => (STRAINS as readonly string[]).indexOf(playingCards.suit(card)) * 13 + playingCards.rank(card);
const suitOf = (c: number) => Math.floor(c / 13);
const high = (mask: number) => 31 - Math.clz32(mask);
const low = (mask: number) => high(mask & -mask);
const above = (mask: number, rank: number) => mask & ~((2 << rank) - 1);
const under = (mask: number, rank: number) => mask & ((1 << rank) - 1);
const size = (mask: number) => {
  let n = 0;
  for (let m = mask; m; m &= m - 1) n++;
  return n;
};

type Table = {
  /** Four suits for each seat, clockwise. */
  hands: number[];
  /** Cards already played, by suit, the ones in this trick included. */
  gone: number[];
  trump: number;
  declarer: number;
  /** True once dummy lies open. */
  open: boolean;
  /** How many tricks declarer's side has, and how many are over. */
  taken: number;
  done: number;
  /** The trick so far. `best` is who is winning it, with the card `top`. */
  count: number;
  led: number;
  top: number;
  best: number;
  /** The suit each side led first, or -1: a defender goes back to partner's. */
  first: number;
};

/** The card `seat` plays by card sense. It reads its own hand, dummy's once that is open, declarer's own from dummy, and the cards played. */
function sense(t: Table, seat: number): number {
  const { hands: h, trump, gone } = t;
  const at = seat * 4;
  const calling = (seat + t.declarer) % 2 === 0;
  const dummy = (t.declarer + 2) % 4;
  // Declarer sees both hands of the pair, and a defender sees dummy's.
  const seenAt = calling ? ((seat + 2) % 4) * 4 : t.open ? dummy * 4 : -1;
  const seen = (s: number) => (seenAt < 0 ? 0 : h[seenAt + s]);
  const unseen = (s: number) => FULL & ~gone[s] & ~h[at + s] & ~seen(s);
  if (t.count === 0) return lead(t, seat, calling, seen, unseen);

  const mine = h[at + t.led];
  const [topSuit, topRank] = [suitOf(t.top), t.top % 13];
  const ruff = trump;
  const winSuit = mine ? t.led : ruff;
  const winners = mine ? (topSuit === t.led ? above(mine, topRank) : 0) : ruff === NONE ? 0 : topSuit === ruff ? above(h[at + ruff], topRank) : h[at + ruff];
  const withMate = t.best !== seat && (t.best + seat) % 2 === 0;
  const last = t.count === 3;
  const giveUp = () => (mine ? t.led * 13 + low(mine) : throwaway(t, seat, seen, unseen));
  if (!winners) return giveUp();
  // Who plays after this, and what can be known of it.
  const next = (seat + 1) % 4;
  const nextSeen = seenAt === next * 4;
  /** What the players still to come could beat the top card with, as far as it can be told. */
  const threat = (s: number, rank: number) => {
    if (last) return 0;
    let mask = unseen(s);
    if (nextSeen) mask = t.count === 2 ? h[seenAt + s] : mask | h[seenAt + s];
    // Following suit comes first, so a hand that shows cards of the suit led can't ruff.
    if (s === ruff && s !== t.led && nextSeen && t.count === 2 && h[seenAt + t.led]) return 0;
    return above(mask, rank);
  };
  const cheapest = low(winners);
  if (withMate) {
    if (last) return giveUp();
    const safe = !threat(topSuit, topRank) && (topSuit === ruff || !mine || true);
    if (safe || (t.count === 2 && topRank > 8 && !nextSeen && calling === false)) return giveUp();
    // Partner's card may be beaten. Put up something better only when it is a real improvement.
    if (!mine) return topSuit !== ruff && topRank < 9 ? winSuit * 13 + cheapest : giveUp();
    const best = high(winners);
    const between = unseen(t.led) | (nextSeen ? h[seenAt + t.led] : 0);
    return under(above(between, topRank), best) ? t.led * 13 + (threat(t.led, best) ? best : lowestSafe(winners, threat, t.led)) : giveUp();
  }
  if (last) return winSuit * 13 + cheapest;
  if (!mine) return winSuit * 13 + (threat(winSuit, cheapest) && nextSeen && t.count === 2 ? lowestSafe(winners, threat, winSuit) : cheapest);
  const best = high(winners);
  if (t.count === 2) {
    // The last of the side to play takes it if it can, as cheaply as is safe.
    if (!threat(t.led, best)) return t.led * 13 + lowestSafe(winners, threat, t.led);
    // Declarer finesses: the lowest card that beats what is there and what dummy or the hand holds beside it.
    const touching = nextToTop(winners, unseen(t.led));
    return t.led * 13 + (calling ? touching : best);
  }
  // Second to play stays low, but takes a trick that would run away, or covers an honour.
  const boss = !above(unseen(t.led) | seen(t.led), best);
  if (calling) {
    const mate = seen(t.led);
    // The partner hand can win it cheaper.
    if (mate && above(mate, topRank)) return giveUp();
    return t.led * 13 + (boss ? lowestSafe(winners, () => 0, t.led) : best);
  }
  if (boss && (trump !== NONE || size(mine) === 1 || topRank > 8)) return t.led * 13 + best;
  if (topRank > 7 && topRank < 12 && best > topRank && size(mine) < 4) return t.led * 13 + cheapest;
  return giveUp();
}
/** The lowest of these that nobody still to play can beat. */
function lowestSafe(winners: number, threat: (s: number, rank: number) => number, s: number): number {
  for (let m = winners; m; m &= m - 1) if (!threat(s, low(m))) return low(m);
  return high(winners);
}
/** The lowest card that is as good as a middle one: a queen from ace, queen, with the king out. */
function nextToTop(winners: number, out: number): number {
  const top = high(winners);
  const rest = winners & ~(1 << top);
  if (!rest) return top;
  const second = high(rest);
  // One card missing between them is worth a finesse.
  return size(under(above(out, second), top)) <= 1 ? second : top;
}

/** The first card of a trick. */
function lead(t: Table, seat: number, calling: boolean, seen: (s: number) => number, unseen: (s: number) => number): number {
  const { hands: h, trump } = t;
  const at = seat * 4;
  const boss = (s: number, rank: number) => !above(unseen(s), rank);
  let [best, bestKey] = [-1, -Infinity];
  const consider = (c: number, key: number) => {
    if (key > bestKey) [best, bestKey] = [c, key];
  };
  const trumps = trump === NONE ? 0 : h[at + trump];
  if (calling) {
    const out = trump === NONE ? 0 : size(unseen(trump));
    const both = trump === NONE ? 0 : trumps | seen(trump);
    for (const s of SUITS) {
      const [mine, mate] = [h[at + s], seen(s)];
      if (!mine) continue;
      const all = mine | mate;
      const left = unseen(s);
      const [top, count] = [high(all), size(mine) + size(mate)];
      const long = Math.max(size(mine), size(mate));
      if (s === trump) {
        if (!out) continue;
        // Trumps are drawn, unless dummy still has something to ruff with a few of its own.
        const short = Math.min(size(mine), size(mate));
        const toRuff = short > 0 && SUITS.some((x) => x !== trump && ((!seen(x) && size(mate) && size(mate) <= size(mine) && size(h[at + x]) > 1) || (!h[at + x] && size(mine) <= size(mate) && size(seen(x)) > 1)));
        const key = (toRuff ? 22 : 45) + (boss(s, top) ? 6 : 0) - (size(both) <= out ? 25 : 0);
        consider(cardFor(mine, mate, left, s), key);
        continue;
      }
      // Ruffs in the hand opposite.
      if (trump !== NONE && !mate && seen(trump) && size(seen(trump)) <= size(trumps)) consider(s * 13 + low(mine), 38);
      const sure = boss(s, top);
      // Without trumps the long suit is set up first, while the others are still stopped.
      const winners = sure ? run(all, left) : 0;
      const setUp = long - winners > 0 && count >= 7 ? long * 2 : 0;
      const danger = trump !== NONE && out && size(left) < 5 ? -8 : 0;
      if (sure) consider(cardFor(mine, mate, left, s), 20 + (setUp && trump === NONE ? setUp : 0) + (winners >= long ? 2 + count * 0.3 : 0) + danger + (t.done + winners > 11 ? 10 : 0));
      else consider(cardFor(mine, mate, left, s), 14 + (trump === NONE ? setUp * 1.5 : setUp * 0.4) + top * 0.3 + count * 0.2);
    }
    return best >= 0 ? best : trump * 13 + low(trumps);
  }
  for (const s of SUITS) {
    const mine = h[at + s];
    if (!mine) continue;
    const n = size(mine);
    const top = high(mine);
    const left = unseen(s);
    const inARow = top > 7 && (mine >> (top - 1)) & 1;
    // Coming round to dummy's weakness, and never into its strength.
    const shown = seen(s);
    const facing = t.open ? ((seat + 1) % 4 === (t.declarer + 2) % 4 ? -1 : 1) * (shown ? high(shown) - 6 : -2) * -0.5 : 0;
    if (s === trump) {
      consider(s * 13 + low(mine), 3 + (n < 3 ? 1 : 0));
      continue;
    }
    if (boss(s, top) && !(shown && above(shown, top)) && (trump === NONE ? n > 3 || t.done > 6 : t.done > 0 || inARow)) {
      consider(s * 13 + top, (trump === NONE ? 14 + n : 14 - n * 0.6) + (t.done > 8 ? 6 : 0));
      continue;
    }
    const partners = t.first === s ? 5 : 0;
    if (trump === NONE) consider(s * 13 + (inARow ? top : n > 3 ? fourth(mine) : top > 7 ? low(mine) : top), n * 2 + (inARow ? 2.5 : 0) + top * 0.1 + partners + facing);
    else {
      const key = (inARow ? 8 : top === 12 ? -4 : top > 8 && n > 1 ? 0 : 4) + (n === 1 && trumps && size(trumps) < 4 ? 5 : 0) + partners + facing + (shown || !t.open ? 0 : size(seen(trump)) ? -5 : 1);
      consider(s * 13 + (inARow || n < 3 ? top : top === 12 ? top : low(mine)), key - (size(left) < 4 ? 2 : 0));
    }
  }
  return best;
}
/** How many tricks the top of a suit wins at once. */
function run(all: number, left: number): number {
  const top = left ? high(left) : -1;
  return size(above(all, top < 0 ? 0 : top)) + (top < 0 && all & 1 ? 1 : 0);
}
/** The card declarer leads from this hand in a suit where the hand across holds `mate`: a winner, or a low one towards strength. */
function cardFor(mine: number, mate: number, left: number, s: number): number {
  const [top, over] = [high(mine), mate ? high(mate) : -1];
  const out = left ? high(left) : -1;
  // High cards come off the short hand first, so that the long one stays open.
  if (top > out && (size(mine) <= size(mate) || over < out)) return s * 13 + top;
  if (over > out) return s * 13 + low(mine);
  if (over > top) return s * 13 + low(mine);
  // The rest of a row pushes the missing card out.
  return s * 13 + (top > 8 && (mine >> (top - 1)) & 1 ? top : low(mine));
}
/** The fourth highest of a suit. */
const fourth = (mask: number) => {
  let m = mask;
  for (let i = 0; i < 3; i++) m &= ~(1 << high(m));
  return high(m);
};

/** The least useful card when there is nothing to follow with: the lowest, sparing a king or queen its guard and a long suit its winners. */
function throwaway(t: Table, seat: number, seen: (s: number) => number, unseen: (s: number) => number): number {
  const { hands: h, trump } = t;
  const at = seat * 4;
  let [best, bestKey] = [-1, Infinity];
  for (const s of SUITS) {
    const held = h[at + s];
    if (s === trump || !held) continue;
    const [c, n, top] = [low(held), size(held), high(held)];
    const out = unseen(s) | ((seat + t.declarer) % 2 ? seen(s) : 0);
    const beaten = size(above(out, top));
    const key = c + (beaten === 0 ? (out ? 12 : 16) : beaten < 3 && n <= beaten + 1 ? 7 : 0) - (n > 4 ? 0 : 0.5 * n);
    if (key < bestKey) [best, bestKey] = [s * 13 + c, key];
  }
  return best >= 0 ? best : trump * 13 + low(h[at + trump]);
}

function play(t: Table, seat: number, card: number): void {
  const [s, r] = [suitOf(card), card % 13];
  t.hands[seat * 4 + s] &= ~(1 << r);
  t.gone[s] |= 1 << r;
  if (t.count === 0) {
    t.led = s;
    [t.top, t.best] = [card, seat];
    if (t.first < 0 && (seat + t.declarer) % 2) t.first = s;
  } else if (s === suitOf(t.top) ? r > t.top % 13 : s === t.trump) [t.top, t.best] = [card, seat];
  t.count++;
  t.open = true;
}
/** Closes a full trick and says who plays next. */
function next(t: Table, seat: number): number {
  if (t.count < 4) return (seat + 1) % 4;
  if ((t.best + t.declarer) % 2 === 0) t.taken++;
  t.done++;
  t.count = 0;
  return t.best;
}

/** Tricks left at which a deal is played out perfectly, every card seen, and not by card sense. */
const SOLVE = 3;

/** Plays the hand out from `seat`'s turn, `first` first. Returns the tricks declarer's side ends it with. */
function playOut(t: Table, seat: number, first: number): number {
  play(t, seat, first);
  seat = next(t, seat);
  while (t.done < 13) {
    if (t.count === 0 && 13 - t.done <= SOLVE) return t.taken + solve(t, seat, 0, 13 - t.done);
    play(t, seat, sense(t, seat));
    seat = next(t, seat);
  }
  return t.taken;
}
/** The tricks declarer's side takes of those left when everyone sees every card. */
function solve(t: Table, seat: number, lo: number, hi: number): number {
  if (t.done === 13) return 0;
  const ours = (seat + t.declarer) % 2 === 0;
  const base = seat * 4;
  const held = t.count && t.hands[base + t.led] ? [t.led] : SUITS;
  let best = ours ? -1 : 14;
  for (const s of held) {
    const mask = t.hands[base + s];
    // Cards with nothing out between them are as good as each other.
    let [m, before] = [mask, -1];
    for (; m; m &= m - 1) {
      const r = low(m);
      if (before >= 0 && !(FULL & ~t.gone[s] & ~mask & under(above(FULL, before), r))) {
        before = r;
        continue;
      }
      before = r;
      const copy: Table = { ...t, hands: t.hands.slice(), gone: t.gone.slice() };
      play(copy, seat, s * 13 + r);
      const after = next(copy, seat);
      const got = copy.taken - t.taken;
      const value = got + solve(copy, after, lo - got, hi - got);
      if (ours ? value > best : value < best) best = value;
      if (ours) lo = Math.max(lo, best);
      else hi = Math.min(hi, best);
      if (lo >= hi) return best;
    }
  }
  return best;
}

/** The table as `me` sees it. */
function tableOf(v: Seen, me: number): { table: Table; isOut: number[] } {
  const seat = (s: string) => v.seats.indexOf(s);
  const t: Table = { hands: Array(16).fill(0), gone: [0, 0, 0, 0], trump: v.trump === null ? NONE : (STRAINS as readonly string[]).indexOf(v.trump), declarer: seat(v.declarer!), open: false, taken: 0, done: 0, count: 0, led: 0, top: 0, best: 0, first: -1 };
  /** The suits a seat has failed to follow, a bit for each. */
  const isOut = [0, 0, 0, 0];
  for (const cards of [...v.played.map((p) => p.cards), v.trick]) {
    for (const p of cards) {
      const c = code(p.card);
      play(t, seat(p.seat), c);
      if (suitOf(c) !== t.led) isOut[seat(p.seat)] |= 1 << t.led;
    }
    if (cards !== v.trick) next(t, me);
  }
  t.hands.fill(0);
  const put = (s: number, cards: readonly string[]) => cards.map(code).forEach((c) => (t.hands[s * 4 + suitOf(c)] |= 1 << c % 13));
  put(me, v.hand);
  if (v.shown) put(seat(v.dummy!), v.shown);
  return { table: t, isOut };
}

/** How many deals are tried for the one that fits the calls best. */
const TRIES = 6;
/** Deals the cards `me` can't see out to the other hands, so that they fit what each has called and played. */
function imagine(v: Seen, me: number, rng: Rng, table: Table, isOut: number[], known: Known[]): () => number[] {
  const dummy = v.seats.indexOf(v.dummy!);
  const inSight = (s: number) => s === me || (v.shown !== null && s === dummy);
  const unseen: number[] = [];
  for (const s of SUITS) for (let m = FULL & ~table.gone[s] & ~(table.hands[me * 4 + s] | table.hands[dummy * 4 + s] | table.hands[((me + 2) % 4) * 4 + s]); m; m &= m - 1) unseen.push(s * 13 + low(m));
  const room = v.seats.map((s, i) => (inSight(i) ? 0 : v.handSizes[s]));
  const gone = v.seats.map((s) => {
    const cards = [...v.played.flatMap((p) => p.cards), ...v.trick].filter((p) => p.seat === s).map((p) => code(p.card));
    return { len: SUITS.map((x) => cards.filter((c) => suitOf(c) === x).length), hcp: cards.reduce((n, c) => n + Math.max(0, (c % 13) - 8), 0) };
  });
  const dealer = v.seats.indexOf(v.dealer);
  const askew = (dealt: number[][]) => {
    let n = 0;
    for (let s = 0; s < 4; s++) {
      if (inSight(s)) continue;
      const k = known[(s - dealer + 4) % 4];
      const len = [...gone[s].len];
      let hcp = gone[s].hcp;
      for (const c of dealt[s]) {
        len[suitOf(c)]++;
        hcp += Math.max(0, (c % 13) - 8);
      }
      // Long suits count for a point or two in what was said.
      n += Math.max(0, k.lo - 2 - hcp) + Math.max(0, hcp - k.hi);
      for (const x of SUITS) n += 2 * (Math.max(0, k.min[x] - len[x]) + Math.max(0, len[x] - k.max[x]));
    }
    return n;
  };
  const may = (s: number, c: number) => !(isOut[s] & (1 << suitOf(c)));
  return () => {
    let best: number[][] = [];
    let bestFit = Infinity;
    for (let k = 0; k < TRIES && bestFit > 0; k++) {
      const dealt = tricks.dealUnseen(unseen, room, may, rng);
      const fit = askew(dealt);
      if (fit < bestFit) [best, bestFit] = [dealt, fit];
    }
    const hands = [...table.hands];
    best.forEach((cards, s) => {
      for (const c of cards) hands[s * 4 + suitOf(c)] |= 1 << c % 13;
    });
    return hands;
  };
}

/** Tricks the hard bot plays out for a card, and the most deals it spreads them over. */
const PLAY_TRICKS = 900;
const PLAY_DEALS = 30;
/** How much better on average another card must be to be played instead of the one card sense would play, in tricks. */
const CLEARLY = 0.08;

/** One of each run of cards that are as good as each other: nothing still out lies between them. */
function distinct(t: Table, seat: number, choices: readonly number[]): number[] {
  return choices.filter((c) => {
    const [s, r] = [suitOf(c), c % 13];
    const mine = t.hands[seat * 4 + s];
    const up = above(mine, r);
    return !up || (FULL & ~t.gone[s] & ~mine & under(above(FULL, r), low(up))) !== 0;
  });
}

function thinkCard(v: Seen, me: number, turn: number, choices: readonly number[], rng: Rng): number {
  const { table, isOut } = tableOf(v, me);
  const plain = sense(table, turn);
  const tried = distinct(table, turn, choices);
  // A card as good as the plain one stands for it.
  if (choices.includes(plain) && !tried.includes(plain)) tried.push(plain);
  if (tried.length === 1) return tried[0];
  const { known } = listen(v.calls.map((c) => c.call));
  const deals = Math.max(4, Math.min(PLAY_DEALS, Math.floor(PLAY_TRICKS / tried.length / (13 - v.tricksDone))));
  const contract = v.contract as Contract;
  const target = levelOf(contract.bid) + 6;
  const side = v.sides[v.declarer!];
  const vulnerable = v.vulnerable.includes(side);
  const sign = v.sides[v.seats[me]] === side ? 1 : -1;
  // A trick matters most when it makes or breaks the contract. Without the root of it, one doubled slam would outweigh every other deal.
  const worth = Array.from({ length: 14 }, (_, n) => {
    const points = duplicate(contract, vulnerable, n);
    return sign * (n * 0.35 + (Math.sign(points) * Math.sqrt(Math.abs(points))) / 14 + (n >= target ? 0.5 : 0));
  });
  const totals = tried.map((c) => (c === plain ? CLEARLY * deals : 0));
  const deal = imagine(v, me, rng, table, isOut, known);
  for (let k = 0; k < deals; k++) {
    const hands = deal();
    tried.forEach((card, i) => {
      totals[i] += worth[playOut({ ...table, hands: [...hands], gone: [...table.gone] }, turn, card)];
    });
  }
  return tried[totals.indexOf(Math.max(...totals))];
}

/** How often easy miscounts its hand, and how often it plays some other card than it should. */
const WRONG = 0.35;
const SLIP = 0.22;

export function chooseMove(v: Seen, seat: string, legal: readonly Move[], rng: Rng, difficulty: BotDifficulty): Move {
  if (legal.length === 1) return legal[0];
  if (v.phase === 'bid') {
    const wrong = difficulty === 'easy' && rng.next() < WRONG ? [-3, -2, 2, 3][rng.int(4)] : 0;
    return { kind: 'call', call: choose(v.calls.map((c) => c.call), shapeOf(v.hand), wrong) };
  }
  const cards = legal.flatMap((m) => (m.kind === 'play' ? [m.card] : []));
  if (difficulty === 'easy' && rng.next() < SLIP) return { kind: 'play', card: cards[rng.int(cards.length)] };
  const [me, turn] = [v.seats.indexOf(seat), v.seats.indexOf(v.turn!)];
  const choices = cards.map(code);
  const chosen = difficulty === 'hard' ? thinkCard(v, me, turn, choices, rng) : sense(tableOf(v, me).table, turn);
  return { kind: 'play', card: cards[Math.max(0, choices.indexOf(chosen))] };
}
