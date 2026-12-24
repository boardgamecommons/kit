// Tabletop auctions: open outcry, once-around, simultaneous sealed-bid and fixed-price.
// Pure JSON state and pure transitions; sealed bids expose `secretsFor` for leak-fuzzer coverage.
import type { SeatId } from '@boardgamecommons/core';

export type AuctionMode = 'open' | 'once-around' | 'sealed' | 'fixed';

export type AuctionState = {
  mode: AuctionMode;
  auctioneer: SeatId;
  /** Clockwise bidding order starting after the auctioneer and ending with the auctioneer. */
  order: SeatId[];
  turn: number;
  highBid: number;
  highBidder: SeatId | null;
  passed: SeatId[];
  sealedBids: Record<SeatId, number>;
  fixedPrice: number | null;
  resolved: boolean;
  winner: SeatId | null;
  price: number;
};

function clockwiseOrder(seats: readonly SeatId[], auctioneer: SeatId): SeatId[] {
  const idx = seats.indexOf(auctioneer);
  if (idx < 0) throw new Error(`auctioneer ${auctioneer} is not seated`);
  return [...seats.slice(idx + 1), ...seats.slice(0, idx), auctioneer];
}

function nextActiveIndex(order: readonly SeatId[], passed: readonly SeatId[], from: number): number {
  for (let step = 1; step <= order.length; step++) {
    const i = (from + step) % order.length;
    if (!passed.includes(order[i])) return i;
  }
  return from;
}

export const auction = {
  create(mode: AuctionMode, auctioneer: SeatId, seats: readonly SeatId[]): AuctionState {
    if (seats.length < 2) throw new Error('an auction needs at least 2 seats');
    return {
      mode,
      auctioneer,
      order: clockwiseOrder(seats, auctioneer),
      turn: 0,
      highBid: 0,
      highBidder: null,
      passed: [],
      sealedBids: {},
      fixedPrice: null,
      resolved: false,
      winner: null,
      price: 0,
    };
  },

  /** Seats that may act now. Returns all remaining bidders simultaneously in an unresolved sealed auction. */
  activeSeats(a: AuctionState): SeatId[] {
    if (a.resolved) return [];
    if (a.mode === 'fixed' && a.fixedPrice === null) return [a.auctioneer];
    if (a.mode === 'sealed') return a.order.filter((s) => !(s in a.sealedBids));
    return [a.order[a.turn]];
  },

  /** Sets the asking price in a fixed-price auction (auctioneer only). */
  setPrice(a: AuctionState, seat: SeatId, price: number): AuctionState {
    if (a.resolved || a.mode !== 'fixed' || a.fixedPrice !== null) throw new Error('cannot set fixed price now');
    if (seat !== a.auctioneer) throw new Error('only the auctioneer may set the price');
    if (!Number.isInteger(price) || price < 0) throw new Error('price must be a non-negative integer');
    return { ...a, fixedPrice: price, turn: 0 };
  },

  /** Places a bid (or buys at the fixed price). */
  bid(a: AuctionState, seat: SeatId, amount: number): AuctionState {
    if (a.resolved) throw new Error('auction is already resolved');
    if (!Number.isInteger(amount) || amount < 0) throw new Error('bid must be a non-negative integer');

    if (a.mode === 'sealed') {
      if (!a.order.includes(seat) || seat in a.sealedBids) throw new Error(`${seat} cannot place a sealed bid now`);
      const sealedBids = { ...a.sealedBids, [seat]: amount };
      if (Object.keys(sealedBids).length < a.order.length) return { ...a, sealedBids };
      // Resolve: highest bid wins; ties broken in clockwise order starting with the auctioneer.
      const tieOrder = [a.auctioneer, ...a.order.filter((s) => s !== a.auctioneer)];
      let bestSeat: SeatId = a.auctioneer;
      let bestAmount = -1;
      for (const s of tieOrder) {
        const v = sealedBids[s] ?? 0;
        if (v > bestAmount) {
          bestAmount = v;
          bestSeat = s;
        }
      }
      return {
        ...a,
        sealedBids,
        highBid: bestAmount,
        highBidder: bestSeat,
        resolved: true,
        winner: bestSeat,
        price: bestAmount,
      };
    }

    if (a.mode === 'fixed') {
      if (a.fixedPrice === null) throw new Error('fixed price has not been set');
      if (a.order[a.turn] !== seat) throw new Error(`not ${seat}'s turn to buy`);
      if (amount !== a.fixedPrice) throw new Error(`fixed price is ${a.fixedPrice}`);
      return { ...a, highBid: amount, highBidder: seat, resolved: true, winner: seat, price: amount };
    }

    if (a.order[a.turn] !== seat) throw new Error(`not ${seat}'s turn to bid`);
    if (amount <= a.highBid) throw new Error(`bid must exceed ${a.highBid}`);

    if (a.mode === 'once-around') {
      const last = a.turn === a.order.length - 1;
      if (last) {
        return { ...a, highBid: amount, highBidder: seat, resolved: true, winner: seat, price: amount };
      }
      return { ...a, highBid: amount, highBidder: seat, turn: a.turn + 1 };
    }

    // Open outcry: bidding clears previous passes? In standard tabletop open outcry (e.g. Modern Art),
    // players may pass out of the current auction; once all but the high bidder have passed, it resolves.
    const next = nextActiveIndex(a.order, a.passed, a.turn);
    const remaining = a.order.filter((s) => !a.passed.includes(s));
    if (remaining.length <= 1) {
      return { ...a, highBid: amount, highBidder: seat, resolved: true, winner: seat, price: amount };
    }
    return { ...a, highBid: amount, highBidder: seat, turn: next };
  },

  /** Passes on bidding (or declines the fixed price). */
  pass(a: AuctionState, seat: SeatId): AuctionState {
    if (a.resolved) throw new Error('auction is already resolved');
    if (a.mode === 'sealed') return auction.bid(a, seat, 0);
    if (a.mode === 'fixed' && a.fixedPrice === null) throw new Error('auctioneer must set a price first');
    if (a.order[a.turn] !== seat) throw new Error(`not ${seat}'s turn to pass`);

    if (a.mode === 'fixed') {
      const passed = [...a.passed, seat];
      // If everyone before the auctioneer passed, the auctioneer buys at the fixed price.
      if (a.turn === a.order.length - 2) {
        return {
          ...a,
          passed,
          highBid: a.fixedPrice!,
          highBidder: a.auctioneer,
          resolved: true,
          winner: a.auctioneer,
          price: a.fixedPrice!,
        };
      }
      return { ...a, passed, turn: a.turn + 1 };
    }

    if (a.mode === 'once-around') {
      const passed = [...a.passed, seat];
      const last = a.turn === a.order.length - 1;
      if (last) {
        const winner = a.highBidder ?? a.auctioneer;
        const price = a.highBidder ? a.highBid : 0;
        return { ...a, passed, resolved: true, winner, price };
      }
      return { ...a, passed, turn: a.turn + 1 };
    }

    // Open outcry
    const passed = a.passed.includes(seat) ? a.passed : [...a.passed, seat];
    const remaining = a.order.filter((s) => !passed.includes(s));
    if (remaining.length === 0) {
      return { ...a, passed, resolved: true, winner: a.highBidder ?? a.auctioneer, price: a.highBidder ? a.highBid : 0 };
    }
    if (remaining.length === 1 && a.highBidder === remaining[0]) {
      return { ...a, passed, resolved: true, winner: a.highBidder, price: a.highBid };
    }
    return { ...a, passed, turn: nextActiveIndex(a.order, passed, a.turn) };
  },

  /** Secret bid tokens hidden from `viewer` while a sealed auction is unresolved. */
  secretsFor(a: AuctionState, viewer: SeatId | null): string[] {
    if (a.mode !== 'sealed' || a.resolved) return [];
    return Object.entries(a.sealedBids)
      .filter(([seat]) => seat !== viewer)
      .map(([seat, amount]) => `sealed:${seat}:${amount}`);
  },
};
