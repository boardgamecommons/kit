// The Euchre bots. They are handed what their seat may see and nothing else: this file never touches the rules' state. Partners work together
// only through what everyone sees: the calls, and the cards played.
// easy: normal's play with slips. normal: adds up what its cards are worth to call, then plays by card sense. hard: deals the unseen cards out
// many ways that fit what has been called and played, plays each choice on, and takes the one that leaves its pair likeliest to win the game.
import type { BotDifficulty, Rng } from '@boardgamecommons/core';
import { playingCards, tricks, type Play } from '@boardgamecommons/tabletop';
import type { Move, View } from './index.ts';
import { handPoints } from './score.ts';

/** What a bot is given: its own seat's view, and this hand's finished tricks, each in play order. */
export type Seen = View & { tricks: Play[][] };

// Before trumps are known a card is suit * 6 + rank, from the nine. Once they are it is suit * 8 + rank, with trumps as suit 3 and the bowers on
// top of them, so a hand is one 32-bit mask and a deal can be played out in a few microseconds.
const suitNo = (suit: string) => (playingCards.suits as readonly string[]).indexOf(suit);
const id = (card: string) => suitNo(playingCards.suit(card)) * 6 + playingCards.rank(card) - 7;
const nameOf = (n: number) => playingCards.at(Math.floor(n / 6) * 13 + (n % 6) + 7);
const suitOf = (n: number) => Math.floor(n / 6);
const everyCard = Array.from({ length: 24 }, (_, n) => n);
const JACK = 2;
/** For each trump suit, the code of every card. The suit of the same colour, two places along, becomes suit 0. */
const CODES = [0, 1, 2, 3].map((trump) => everyCard.map((n) => {
  const from = (suitOf(n) - trump + 4) % 4;
  if (n % 6 === JACK && from % 2 === 0) return from === 0 ? 31 : 30;
  return [24, 8, 0, 16][from] + (n % 6);
}));
const maskOf = (cards: readonly number[], trump: number) => {
  let mask = 0;
  for (const n of cards) mask |= 1 << CODES[trump][n];
  return mask;
};
/** Every card there is, by code. */
const PACK = maskOf(everyCard, 0);
const TRUMPS = 0xff << 24;
const SIDE_SUITS = [0, 1, 2];
const high = (mask: number) => 31 - Math.clz32(mask);
const low = (mask: number) => high(mask & -mask);
const suitMask = (code: number) => 0xff << (code & 24);
const size = (mask: number) => {
  let n = 0;
  for (let m = mask; m; m &= m - 1) n++;
  return n;
};

type Table = {
  /** A mask for each seat. */
  hands: number[];
  /** Cards everyone has seen: the ones played, and a card turned down. */
  gone: number;
  maker: number;
  /** The seat sitting out, or -1. */
  out: number;
  /** Tricks by pair. */
  taken: number[];
  /** The trick so far. `best` is who is winning it, with the card `top`. */
  count: number;
  led: number;
  top: number;
  best: number;
};

const beats = (card: number, top: number) => (card >> 3 === top >> 3 ? card > top : card >= 24);
const after = (t: Table, seat: number) => ((seat + 1) % 4 === t.out ? (seat + 2) % 4 : (seat + 1) % 4);

/** The least useful card to throw: the lowest, or the last of a side suit when there is a trump to use the gap. */
function throwaway(mine: number): number {
  let [best, bestKey] = [-1, Infinity];
  for (const s of SIDE_SUITS) {
    const held = mine & (0xff << (s * 8));
    if (!held) continue;
    const c = low(held);
    const key = (c & 7) + (mine & TRUMPS && !(held & (held - 1)) ? -2 : 0) + ((c & 7) === 5 ? 4 : 0);
    if (key < bestKey) [best, bestKey] = [c, key];
  }
  return best >= 0 ? best : low(mine);
}

/** The card `seat` plays by card sense. It reads its own hand, the cards played and who called, and no other hand. */
function sense(t: Table, seat: number): number {
  const mine = t.hands[seat];
  if (!(mine & (mine - 1))) return high(mine);
  const mate = (seat + 2) % 4;
  const unseen = PACK & ~t.gone & ~mine;
  /** Nothing still out can beat this card in its suit. */
  const boss = (c: number) => high(unseen & suitMask(c) | 1 << (c & 24)) <= c;
  const trumps = mine & TRUMPS;

  if (t.count === 0) {
    const calling = t.maker % 2 === seat % 2;
    // The makers draw trumps while the others may hold some.
    if (calling && trumps && unseen & TRUMPS && (boss(high(trumps)) || t.maker === mate || size(trumps) > 2)) return high(trumps);
    let [best, bestKey] = [-1, -Infinity];
    for (const s of SIDE_SUITS) {
      const held = mine & (0xff << (s * 8));
      if (!held) continue;
      const top = high(held);
      // A sure card goes first, from the suit the others are likeliest to follow. Failing that, a short suit soon lets it trump.
      const key = boss(top) ? 20 + size(unseen & suitMask(top)) : (trumps ? -3 * size(held) : 0) + (top & 7) * 0.5;
      if (key > bestKey) [best, bestKey] = [top, key];
    }
    if (best >= 0 && (bestKey >= 20 || !trumps || !boss(high(trumps)) || !calling)) return best;
    return trumps ? high(trumps) : best;
  }

  const last = t.count === (t.out < 0 ? 3 : 2);
  const follow = mine & (0xff << (t.led * 8));
  const choices = follow || trumps;
  // Of the cards that follow or trump, those that would win the trick as it stands.
  const winners = follow && t.top >= 24 && t.led !== 3 ? 0 : t.top >> 3 === high(choices | 1) >> 3 ? choices & ~((2 << t.top) - 1) : choices;
  const withMate = t.best === mate;
  const giveUp = follow ? low(follow) : throwaway(mine);
  if (!winners || (withMate && (last || boss(t.top) || !follow && (t.top & 7) > 3))) return giveUp;
  if (last || !follow) return low(winners);
  const top = high(winners);
  return boss(top) || !withMate ? top : giveUp;
}

function play(t: Table, seat: number, card: number): void {
  t.hands[seat] &= ~(1 << card);
  t.gone |= 1 << card;
  if (t.count === 0) [t.led, t.top, t.best] = [card >> 3, card, seat];
  else if (beats(card, t.top)) [t.top, t.best] = [card, seat];
  t.count++;
}

/** Closes a full trick and says who plays next. */
function next(t: Table, seat: number): number {
  if (t.count < (t.out < 0 ? 4 : 3)) return after(t, seat);
  t.taken[t.best % 2]++;
  t.count = 0;
  return t.best;
}

/** Plays the hand out by card sense from `seat`'s turn. Returns the tricks the makers end it with. */
function playOut(t: Table, seat: number, first = -1): number {
  if (first >= 0) {
    play(t, seat, first);
    seat = next(t, seat);
  }
  while (t.taken[0] + t.taken[1] < 5) {
    play(t, seat, sense(t, seat));
    seat = next(t, seat);
  }
  return t.taken[t.maker % 2];
}

/** The tricks each trump is worth to the hand that names it, from the nine up to the right bower. */
const TRUMP_WORTH = [0.4, 0.4, 0, 0.45, 0.5, 0.6, 0.75, 1.1];
/** The least a hand must be worth to name trumps, and to do it without a partner. */
const ENOUGH = 1.9;
const ALONE = 3;
/** How much of the turned card's worth counts when it goes to a partner, or against when it goes to a rival. */
const GIFT = 0.5;

/** What a hand is worth in tricks if its owner names trumps, beyond the one its partner is good for. */
function strength(mine: number): number {
  let n = 0;
  for (let m = mine & TRUMPS; m; m &= m - 1) n += TRUMP_WORTH[high(m & -m) & 7];
  for (const s of SIDE_SUITS) {
    const held = (mine >>> (s * 8)) & 0xff;
    n += !held ? 0.27 : (held & 32 ? 0.4 : 0) + (held & 16 ? 0.05 : 0);
  }
  return n;
}

/** The hand left when the dealer lays away the card it can best spare. */
function layAway(mine: number): number {
  let [best, bestWorth] = [mine, -Infinity];
  for (let m = mine; m; m &= m - 1) {
    const card = m & -m;
    const worth = strength(mine & ~card) - (high(card) & 7) * 0.001;
    if (worth > bestWorth) [best, bestWorth] = [mine & ~card, worth];
  }
  return best;
}

type Deal = { dealer: number; turned: number; stick: boolean };
type Call = { trump: number; alone: boolean };

/** What the hand is worth with `trump` named by `seat`, with the turned card in the hand it would go to. */
function callWorth(d: Deal, held: readonly number[], seat: number, trump: number): number {
  const mine = maskOf(held, trump);
  if (trump !== suitOf(d.turned)) return strength(mine);
  const card = CODES[trump][d.turned];
  if (seat === d.dealer) return strength(layAway(mine | (1 << card)));
  return strength(mine) + TRUMP_WORTH[card & 7] * (seat % 2 === d.dealer % 2 ? GIFT : -GIFT);
}

/** What a seat says by adding up its hand, as the call numbered `turn` from 0, or null to pass. `luck` is how far easy misjudges it. */
function say(d: Deal, held: readonly number[], turn: number, luck = 0): Call | null {
  const seat = (d.dealer + 1 + turn) % 4;
  const up = suitOf(d.turned);
  let [trump, best] = [up, turn < 4 ? callWorth(d, held, seat, up) : -Infinity];
  if (turn >= 4) {
    for (let s = 0; s < 4; s++) {
      if (s === up) continue;
      const worth = callWorth(d, held, seat, s);
      if (worth > best) [trump, best] = [s, worth];
    }
  }
  best += luck;
  if (best < ENOUGH && !(d.stick && turn === 7)) return null;
  return { trump, alone: best >= ALONE };
}

/** The makers' tricks when trumps are called on these hands, played out by card sense. */
function playCall(d: Deal, dealt: readonly number[][], maker: number, { trump, alone }: Call): number {
  const out = alone ? (maker + 2) % 4 : -1;
  const hands = dealt.map((cards) => maskOf(cards, trump));
  const turned = 1 << CODES[trump][d.turned];
  // A dealer whose partner goes alone sits out and never takes the card.
  const takes = trump === suitOf(d.turned) && out !== d.dealer;
  if (takes) hands[d.dealer] = layAway(hands[d.dealer] | turned);
  const first = (d.dealer + 1) % 4;
  const t: Table = { hands, gone: takes ? 0 : turned, maker, out, taken: [0, 0], count: 0, led: 0, top: 0, best: 0 };
  return playOut(t, first === out ? (first + 1) % 4 : first);
}

/** How the hands that score fall: the points, and how often either pair takes them. */
const SCORES = [[1, 0.31], [2, 0.16], [4, 0.03]];
const chances = new Map<number, number>();
/** The chance of winning the game for a pair that needs `us` more points against one that needs `them`, were the pairs level. */
function chance(us: number, them: number): number {
  if (us <= 0) return 1;
  if (them <= 0) return 0;
  const key = us * 16 + them;
  let p = chances.get(key);
  if (p === undefined) {
    p = SCORES.reduce((sum, [n, often]) => sum + often * (chance(us - n, them) + chance(us, them - n)), 0);
    chances.set(key, p);
  }
  return p;
}

/** The chance `me`'s pair wins the game once a hand is scored. No maker means it was thrown in. */
function worth(v: Seen, me: number, maker: number, taken: number, alone: boolean): number {
  const teams = me % 2 ? [v.scores.Silver, v.scores.Gold] : [v.scores.Gold, v.scores.Silver];
  const [us, them] = teams.map((n) => v.house.target - n);
  const points = maker < 0 ? 0 : handPoints(taken, alone) * (maker % 2 === me % 2 ? 1 : -1);
  return points > 0 ? chance(us - points, them) : chance(us, them + points);
}

const dealOf = (v: Seen): Deal => ({ dealer: v.seats.indexOf(v.dealer), turned: id(v.turned), stick: v.house.stick });

/** The trump suit, or before one is named the suit turned up. */
const trumpOf = (v: Seen) => suitNo(v.trump ?? playingCards.suit(v.turned));

/** The table as `me` sees it: every hand but its own is empty. */
function tableOf(v: Seen, me: number): { table: Table; played: number[][]; isOut: number[] } {
  const seat = (s: string) => v.seats.indexOf(s);
  const { dealer, turned } = dealOf(v);
  const trump = trumpOf(v);
  const codes = CODES[trump];
  const [maker, out] = [v.maker, v.out].map((s) => (s ? seat(s) : -1));
  const t: Table = { hands: [0, 0, 0, 0], gone: 0, maker, out, taken: [0, 0], count: 0, led: 0, top: 0, best: me };
  const played: number[][] = [[], [], [], []];
  /** The suits a seat has failed to follow. */
  const isOut = [0, 0, 0, 0];
  for (const cards of [...v.tricks, v.trick]) {
    for (const p of cards) {
      const [s, c] = [seat(p.seat), id(p.card)];
      play(t, s, codes[c]);
      played[s].push(c);
      if (codes[c] >> 3 !== t.led) isOut[s] |= 0xff << (t.led * 8);
    }
    if (cards !== v.trick) next(t, me);
  }
  // Turned down, or left lying because the dealer sits out.
  if (trump !== suitOf(turned) || t.out === dealer) t.gone |= 1 << codes[turned];
  t.hands[me] = maskOf(v.hand.map(id), trump);
  return { table: t, played, isOut };
}

/** How many deals are tried for one in which everybody would have called as they did. */
const TRIES = 4;

/** Deals the cards `me` can't see out to the other hands, the kitty and the dealer's laid-away card. */
function imagine(v: Seen, me: number, rng: Rng, { table, played, isOut }: ReturnType<typeof tableOf>): () => number[][] {
  const d = dealOf(v);
  const mine = v.hand.map(id);
  const known = [...mine, ...played.flat(), d.turned, ...(v.laid ? [id(v.laid)] : [])];
  const unseen = everyCard.filter((c) => !known.includes(c));
  const trump = trumpOf(v);
  const codes = CODES[trump];
  // Another seat took the turned card and laid one away. It has the card still, unless it has played it or shown it has no trumps.
  const took = me !== d.dealer && v.trump === playingCards.suit(v.turned) && table.out !== d.dealer;
  const shown = played[d.dealer].includes(d.turned);
  const holds = took && !shown && !(isOut[d.dealer] & TRUMPS);
  const LAID = 5;
  const room = [...v.seats.map((s, i) => (i === me ? 0 : v.handSizes[s] - (holds && i === d.dealer ? 1 : 0))), 3, took && (holds || shown) ? 1 : 0];
  // Nobody lays away a trump or an ace when there is anything else.
  const may = (s: number, c: number) => (s < 4 ? !(isOut[s] & (1 << codes[c])) : s !== LAID || (codes[c] < 24 && c % 6 !== 5));
  const fits = (dealt: number[][]) => v.calls.every(({ seat, call }, turn) => {
    const s = v.seats.indexOf(seat);
    if (s === me) return true;
    const held = [...dealt[s], ...played[s]];
    const said = say(d, took && s === d.dealer ? [...held, ...dealt[LAID]].filter((c) => c !== d.turned) : held, turn);
    return call === 'pass' ? !said : said?.trump === trump;
  });
  return () => {
    for (let k = 1; ; k++) {
      const dealt = tricks.dealUnseen(unseen, room, may, rng);
      dealt[me] = mine;
      if (holds) dealt[d.dealer].push(d.turned);
      if (k === TRIES || fits(dealt)) return dealt;
    }
  };
}

const best = <T>(choices: readonly T[], totals: readonly number[]): T => choices[totals.indexOf(Math.max(...totals))];

/** Deals the hard bot imagines for a call. */
const CALL_DEALS = 32;
/** Tricks it plays out for a card, and the most deals it spreads them over. */
const PLAY_TRICKS = 800;
const PLAY_DEALS = 100;
/** The chance of winning by which another card must beat the one card sense would play. */
const CLEARLY = 0.01;
/** How far short of a sound call a hand may fall and still be worth a thought. */
const DOUBT = 0.7;

function thinkCall(v: Seen, me: number, legal: readonly Move[], rng: Rng): Move {
  const d = dealOf(v);
  const mine = v.hand.map(id);
  const turn = v.calls.length;
  const choices = legal.map((move) => {
    const said = move.kind === 'call' ? move.call : '';
    if (said === 'pass') return { move, call: null, short: 0 };
    const call = { trump: turn < 4 ? suitOf(d.turned) : suitNo(said[5]), alone: said.endsWith('-alone') };
    return { move, call, short: (call.alone ? ALONE : ENOUGH) - callWorth(d, mine, me, call.trump) };
  });
  const least = Math.min(...choices.map((c) => c.short));
  const tried = choices.filter((c) => c.short <= Math.max(least, DOUBT));
  if (tried.length === 1) return tried[0].move;
  const totals = tried.map(() => 0);
  const deal = imagine(v, me, rng, tableOf(v, me));
  for (let k = 0; k < CALL_DEALS; k++) {
    const dealt = deal();
    tried.forEach(({ call }, i) => {
      let [said, at] = [call, turn];
      // After a pass the others are taken to call by adding up the hands imagined for them.
      while (!said && ++at < 8) said = say(d, dealt[(d.dealer + 1 + at) % 4], at);
      const maker = (d.dealer + 1 + at) % 4;
      totals[i] += said ? worth(v, me, maker, playCall(d, dealt, maker, said), said.alone) : worth(v, me, -1, 0, false);
    });
  }
  return best(tried, totals).move;
}

/** Tries each card, to play or to lay away, against imagined deals. */
function thinkCard(v: Seen, me: number, cards: readonly number[], rng: Rng): number {
  const seen = tableOf(v, me);
  const { table } = seen;
  const trump = trumpOf(v);
  const laying = v.phase === 'discard';
  const first = laying ? v.seats.indexOf(v.leader) : me;
  const deals = Math.min(PLAY_DEALS, Math.ceil(PLAY_TRICKS / cards.length / (5 - v.tricksDone)));
  const plain = laying ? -1 : sense(table, me);
  const totals = cards.map((card) => (card === plain ? CLEARLY * deals : 0));
  const deal = imagine(v, me, rng, seen);
  for (let k = 0; k < deals; k++) {
    const hands = deal().slice(0, 4).map((held) => maskOf(held, trump));
    cards.forEach((card, i) => {
      const t = { ...table, hands: [...hands], taken: [...table.taken] };
      if (laying) t.hands[me] &= ~(1 << card);
      totals[i] += worth(v, me, t.maker, playOut(t, first, laying ? -1 : card), v.alone);
    });
  }
  return best(cards, totals);
}

/** A move for `seat` from what it can see. `legal` is what it may do now. */
export function chooseMove(v: Seen, seat: string, legal: Move[], rng: Rng, difficulty: BotDifficulty): Move {
  if (legal.length === 1) return legal[0];
  const me = v.seats.indexOf(seat);
  if (v.phase === 'order' || v.phase === 'name') {
    if (difficulty === 'hard') return thinkCall(v, me, legal, rng);
    const said = say(dealOf(v), v.hand.map(id), v.calls.length, difficulty === 'easy' ? (rng.next() - 0.5) * 2 : 0);
    const call = said ? (v.phase === 'order' ? 'order' : `name-${playingCards.suits[said.trump]}`) + (said.alone ? '-alone' : '') : 'pass';
    return { kind: 'call', call };
  }
  if (difficulty === 'easy' && rng.next() < 0.25) return legal[rng.int(legal.length)];
  const codes = CODES[trumpOf(v)];
  const cards = legal.flatMap((m) => (m.kind === 'call' ? [] : [codes[id(m.card)]]));
  let card: number;
  if (difficulty === 'hard') card = thinkCard(v, me, cards, rng);
  else if (v.phase === 'play') card = sense(tableOf(v, me).table, me);
  else {
    const mine = maskOf(v.hand.map(id), trumpOf(v));
    card = high(mine & ~layAway(mine));
  }
  // Card sense knows the rules, and this makes sure: a bot never sends a card it may not play.
  return legal[Math.max(0, cards.indexOf(card))];
}
