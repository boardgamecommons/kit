// The smallest whole game with everything a trumps game may need. Four play in pairs with a doubled pack of 24 and two jokers: 35 bids, pass,
// double and redouble; the winner picks up the kitty, lays as many away, and plays partner's hand from the table. Three play with 32 cards and a
// joker, a kitty of three, and nobody's hand shown.
import type { Game, SeatId } from '@boardgamecommons/core';
import { bidding, deck, hand, kitty, playingCards, teams, tricks, trumps, zones, type BiddingRules, type Call, type Play, type Zones } from '@boardgamecommons/tabletop';
import { STRAINS } from './bids.ts';

/** `4-H` and not `4H`, which is a card: the leak check would take a bid for one that is hidden. */
const BIDS = [1, 2, 3, 4, 5, 6, 7].flatMap((n) => STRAINS.map((s) => `${n}-${s}`));
const SIDES = ['North–South', 'East–West'];

export type Move = { kind: 'call'; call: string } | { kind: 'discard'; card: string } | { kind: 'play'; card: string };
export type State = {
  seats: SeatId[]; phase: 'auction' | 'discard' | 'play' | 'over'; calls: Call[]; zones: Zones; declarer: SeatId | null; size: number;
  leader: SeatId; tricksDone: number; lastTrick: { cards: Play[]; winner: SeatId } | null;
};
export type View = Omit<State, 'zones'> & {
  hand: string[]; handSizes: { [seat: string]: number }; kitty: string[]; kittySize: number; dummy: SeatId | null; shown: string[] | null; trick: Play[]; turn: SeatId | null; taken: { [seat: string]: number }; trump: string | null;
};

const H = (s: SeatId) => `hand:${s}`;
const W = (s: SeatId) => `won:${s}`;
const by = <T>(seats: SeatId[], f: (s: SeatId) => T) => Object.fromEntries(seats.map((s) => [s, f(s)]));
const rules = (s: Pick<State, 'seats'>): BiddingRules => ({ bids: BIDS, sides: s.seats.length === 4 ? teams.split(s.seats, SIDES) : undefined });
/** How to read the cards: the joker, then both bowers, then the rest of trumps. */
export const reading = (strain: string | undefined) => trumps(strain && strain !== 'N' ? { suit: strain, top: ['X', ...playingCards.bowers(strain)] } : { top: ['X'] });
const cardsOf = (s: State) => reading(bidding.standing(s.calls)?.bid.slice(-1));
const dummyOf = (s: State) => (s.seats.length === 4 && s.declarer ? s.seats[(s.seats.indexOf(s.declarer) + 2) % 4] : null);
/** Dummy goes down once the first card is led. */
const shown = (s: State) => (s.phase === 'play' && (s.tricksDone || s.zones.trick.length) ? dummyOf(s) : null);
const playing = (s: State) => tricks.turn(s.seats, s.leader, s.zones.trick.length);
const turnOf = (s: State): SeatId | null => {
  if (s.phase === 'over') return null;
  if (s.phase === 'auction') return bidding.turn(s.seats, s.seats[0], s.calls, rules(s));
  if (s.phase === 'discard') return s.declarer;
  return playing(s) === dummyOf(s) ? s.declarer : playing(s);
};

function legal(s: State, seat: SeatId): Move[] {
  if (turnOf(s) !== seat) return [];
  if (s.phase === 'auction') return bidding.legal(s.seats, s.seats[0], s.calls, rules(s), seat).map((call) => ({ kind: 'call', call }));
  const cards = cardsOf(s);
  const from = s.zones[H(s.phase === 'play' ? playing(s) : seat)];
  const led = s.phase === 'play' ? tricks.mustFollow(from, s.zones.trick, cards) : null;
  return [...new Set(from)].filter((c) => !led || cards.suit(c) === led).sort(cards.compare).map((card) => ({ kind: s.phase as 'play' | 'discard', card }));
}

const game: Game<State, Move, View> = {
  id: 'auction-game',
  name: 'Auction fixture',
  minSeats: 3,
  maxSeats: 4,
  setup({ seats, rng }) {
    const [ids, each] = seats.length === 4 ? [playingCards.pack({ from: '9', copies: 2, jokers: 2 }), 12] : [playingCards.pack({ from: '7', jokers: 1 }), 10];
    let d = deck.shuffle(deck.create(ids), rng);
    const z = zones.create([...seats.map(H), 'trick', 'kitty', ...seats.map(W)]);
    for (const s of seats) {
      const r = deck.draw(d, each);
      [d, z[H(s)]] = [r.deck, r.drawn];
    }
    z.kitty = d.cards;
    return { seats: [...seats], phase: 'auction', calls: [], zones: z, declarer: null, size: d.cards.length, leader: seats[0], tricksDone: 0, lastTrick: null };
  },
  activeSeats: (s) => [turnOf(s)].flatMap((t) => t ?? []),
  getLegalMoves: legal,
  applyMove(s, seat, move) {
    if (!legal(s, seat).some((m) => JSON.stringify(m) === JSON.stringify(move))) return { ok: false, error: 'You cannot do that now.' };
    if (move.kind === 'call') {
      // Others have heard it, so it can't be taken back. Neither can a card once it is played.
      const calls = [...s.calls, { seat, call: move.call }];
      const events = [{ type: 'called', seat, call: move.call }];
      if (bidding.turn(s.seats, s.seats[0], calls, rules(s))) return { ok: true, state: { ...s, calls }, events, reveal: true };
      const won = bidding.standing(calls);
      if (!won) return { ok: true, state: { ...s, calls, phase: 'over' }, events, reveal: true };
      const z = { ...s.zones, [H(won.seat)]: [...s.zones[H(won.seat)], ...s.zones.kitty], kitty: [] };
      return { ok: true, state: { ...s, calls, phase: 'discard', declarer: won.seat, zones: z }, events: [...events, { type: 'won-auction', seat: won.seat }], reveal: true };
    }
    if (move.kind === 'discard') {
      const { hand: left } = kitty.discard(s.zones[H(seat)], [move.card], 1)!;
      const z = { ...s.zones, [H(seat)]: left, kitty: [...s.zones.kitty, move.card] };
      const done = z.kitty.length === s.size;
      return { ok: true, state: { ...s, zones: z, phase: done ? 'play' : 'discard', leader: s.seats[(s.seats.indexOf(seat) + 1) % s.seats.length] }, events: [{ type: 'discarded', seat }] };
    }
    const from = playing(s);
    let z = zones.move(s.zones, move.card, 'trick', H(from));
    let next: State = { ...s, zones: z };
    const events = [{ type: 'played', seat: from, card: move.card }];
    if (z.trick.length === s.seats.length) {
      const cards = tricks.plays(s.seats, s.leader, z.trick);
      const winner = cards[tricks.winner(z.trick, cardsOf(s))].seat;
      z = { ...z, [W(winner)]: [...z[W(winner)], ...z.trick], trick: [] };
      const over = s.seats.every((x) => !z[H(x)].length);
      next = { ...next, zones: z, leader: winner, tricksDone: s.tricksDone + 1, lastTrick: { cards, winner }, phase: over ? 'over' : 'play' };
    }
    return { ok: true, state: next, events, reveal: true };
  },
  projectView(s, seat) {
    const { zones: z, seats, phase, calls, declarer, size, leader, tricksDone, lastTrick } = s;
    const cards = cardsOf(s);
    const dummy = shown(s);
    return {
      seats, phase, calls, declarer, size, leader, tricksDone, lastTrick,
      hand: seat !== null && seats.includes(seat) ? [...z[H(seat)]].sort(cards.compare) : [],
      handSizes: by(seats, (x) => z[H(x)].length),
      kitty: kitty.seen(z.kitty, declarer, seat).sort(cards.compare),
      kittySize: z.kitty.length,
      dummy,
      shown: dummy === null ? null : [...z[H(dummy)]].sort(cards.compare),
      trick: tricks.plays(seats, leader, z.trick),
      turn: turnOf(s),
      taken: by(seats, (x) => z[W(x)].length / seats.length),
      trump: declarer && cards.trump,
    };
  },
  computeBotMove(s, seat, rng) {
    const may = legal(s, seat);
    // Whoever opens bids, and everyone else passes.
    return s.phase === 'auction' && s.calls.length ? may.at(-1)! : may[rng.int(may.length)];
  },
  handleAbandon: (s) => s,
  outcome(s) {
    if (s.phase !== 'over') return null;
    const scores = by(s.seats, (x) => s.zones[W(x)].length / s.seats.length);
    const best = Math.max(...Object.values(scores));
    return { winners: s.seats.filter((x) => scores[x] === best), scores };
  },
  // Two of a card may be in two hands, so what is hidden is said by who may see it.
  secretAudiences(s) {
    const { zones: z, seats, declarer, lastTrick } = s;
    const dummy = shown(s);
    const open = [...z.trick, ...(lastTrick?.cards.map((c) => c.card) ?? []), ...(dummy ? z[H(dummy)] : [])];
    return hand.audiences(by(seats, (x) => [...z[H(x)], ...(x === declarer ? z.kitty : [])]), declarer ? [] : z.kitty, open);
  },
};
export default game;
