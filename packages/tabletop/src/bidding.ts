// The bidding in a card game, as in bridge, 500 or pinochle: whose turn it is to call, what they may say, whose bid stands and when it is over. The calls so far
// are the whole state, so keep them in the game's own.
import type { SeatId } from '@boardgamecommons/core';

/** One thing said in the auction: a bid, or `pass`, `double` or `redouble`. */
export type Call = { seat: SeatId; call: string };

export interface BiddingRules {
  /** Every bid there is, lowest first, in names of the game's own. A new bid must be higher than the one that stands. Name them unlike cards,
   * `4-H` and not `4H`: the leak check looks for the names of hidden cards. */
  bids: readonly string[];
  /** Set it when a seat that has passed may not bid again, as in 500. By default a pass leaves you in, as in bridge. */
  passIsOut?: boolean;
  /** Each seat's side, for a game with doubling: rivals double, and the bidder's side redoubles. Leave it out for a game without. A double is
   * for an auction where a pass leaves you in. */
  sides?: { readonly [seat: string]: string };
}

export type Standing = { seat: SeatId; bid: string; doubled: 1 | 2 | 4 };

const PASS = 'pass';
const DOUBLE = 'double';
const REDOUBLE = 'redouble';

/** The bid to beat, who made it and whether it is doubled, or null when nobody has bid. */
function standing(calls: readonly Call[]): Standing | null {
  const at = calls.findLastIndex(({ call }) => call !== PASS && call !== DOUBLE && call !== REDOUBLE);
  if (at < 0) return null;
  const since = calls.slice(at + 1).map((c) => c.call);
  return { seat: calls[at].seat, bid: calls[at].call, doubled: since.includes(REDOUBLE) ? 4 : since.includes(DOUBLE) ? 2 : 1 };
}

/** Who calls next, or null when the auction is over. `seats` go clockwise and `first` opens. */
function turn(seats: readonly SeatId[], first: SeatId, calls: readonly Call[], { passIsOut }: BiddingRules): SeatId | null {
  const top = standing(calls);
  const out = new Set(passIsOut ? calls.filter((c) => c.call === PASS).map((c) => c.seat) : []);
  const passes = calls.length - 1 - calls.findLastIndex((c) => c.call !== PASS);
  // It is over when the bidder is the only one left, or when nobody has bid and nobody is left to.
  if (passIsOut ? seats.every((s) => out.has(s) || s === top?.seat) : passes >= seats.length - (top ? 1 : 0)) return null;
  const last = calls.at(-1);
  if (!last) return first;
  const from = seats.indexOf(last.seat);
  return seats.map((_, i) => seats[(from + 1 + i) % seats.length]).find((s) => !out.has(s))!;
}

/** What `seat` may say now: each higher bid, then a double or redouble, then pass. Empty when it is not its turn. */
function legal(seats: readonly SeatId[], first: SeatId, calls: readonly Call[], rules: BiddingRules, seat: SeatId): string[] {
  if (turn(seats, first, calls, rules) !== seat) return [];
  const top = standing(calls);
  const { bids, sides } = rules;
  const ours = top && sides && sides[top.seat] === sides[seat];
  const raise = !top || !sides ? [] : top.doubled === 1 && !ours ? [DOUBLE] : top.doubled === 2 && ours ? [REDOUBLE] : [];
  return [...bids.slice(top ? bids.indexOf(top.bid) + 1 : 0), ...raise, PASS];
}

export const bidding = { standing, turn, legal };
