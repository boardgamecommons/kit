// 500 for two pairs, or for three on their own. Pure rules: every card lives in one tabletop zone, state is plain JSON.
// Zones: `hand:<seat>`, `trick` (in play order, led by `leader`), `won:<seat>` (tricks taken this hand), `kitty` (three cards nobody sees until
// the winner of the bidding takes them) and `laid` (the three laid away for them).
import type { BotDifficulty, Game, GameEvent, GameOption, MoveResult, Outcome, Rng, SeatId } from '@boardgamecommons/core';
import { bidding, deck, hand, kitty, playingCards, teams, tricks, trumps, zones } from '@boardgamecommons/tabletop';
import type { BiddingRules, Call, Play, TrickCards, Zones } from '@boardgamecommons/tabletop';
import { chooseMove } from './bot.ts';
import { BIDS, MISERE, OPEN_MISERE, TARGET, TEAMS, TRICK, bidPoints, isMisere, levelOf, made, trumpOf } from './score.ts';

const { name, suits, joker } = playingCards;
const SUIT_WORD: Record<string, string> = { C: 'clubs', D: 'diamonds', S: 'spades', H: 'hearts' };
const HAND = 10;
const KITTY = 3;
/** 43 cards for four players, and 33 for three. */
export const packFor = (players: number): string[] => playingCards.pack({ from: players === 3 ? '7' : { C: '5', S: '5', D: '4', H: '4' }, jokers: 1 });

const OPTIONS: GameOption[] = [{ id: 'misere', label: 'Misère bids', kind: 'switch', default: true }];

/** How this table plays, fixed at setup. */
export type House = { misere: boolean };
/** `lay`: whoever won the bidding has taken the kitty and lays three cards away. */
export type Phase = 'bid' | 'lay' | 'play' | 'over';
/** `name` gives the joker a suit before the first lead. `suit` on a card played is the suit a joker is led as. */
export type Move =
  | { kind: 'call'; call: string }
  | { kind: 'lay'; cards: [string, string, string] }
  | { kind: 'name'; suit: string }
  | { kind: 'play'; card: string; suit?: string };
type By<T> = { [key: string]: T };
export type LastTrick = { cards: Play[]; winner: string };
export type HandResult = {
  /** The hand's number, from 1. */
  hand: number;
  bidder: string;
  /** The bidder's pair, or the bidder at a table of three. */
  side: string;
  bid: string;
  /** Tricks the bidder's side took. */
  taken: number;
  made: boolean;
  /** What every side scored for the hand. */
  points: By<number>;
};
export type State = {
  seats: string[];
  house: House;
  zones: Zones;
  phase: Phase;
  handNo: number;
  calls: Call[];
  bidder: string | null;
  bid: string | null;
  /** The three cards that came from the kitty, until three are laid away. Its owner alone is told. */
  picked: string[];
  /** The suit the bidder gave the joker, for a hand without trumps. */
  jokerSuit: string | null;
  /** The suit the joker in this trick was led as. */
  ledAs: string | null;
  /** Suits led so far, for a hand without trumps: a joker can't be led as one of them. */
  suitsLed: string[];
  leader: string;
  tricksDone: number;
  /** Most recently completed trick in the current hand, cleared on a fresh deal. */
  lastTrick: LastTrick | null;
  lastHand: HandResult | null;
  /** By side: a pair, or a seat at a table of three. */
  scores: By<number>;
  /** The sides that won, once it is over. */
  won: string[];
};
export type View = Omit<State, 'zones'> & {
  dealer: string;
  /** Each seat's side. */
  sides: By<string>;
  hand: string[];
  handSizes: By<number>;
  trick: Play[];
  /** The suit to follow. The left bower leads trumps, not the suit printed on it. */
  led: string | null;
  trump: string | null;
  turn: string | null;
  /** The bidder's partner in a misere, who sits the hand out. */
  out: string | null;
  /** Tricks taken this hand. */
  taken: By<number>;
  /** The cards laid away: the bidder alone is told. */
  laid: string[];
  /** The bidder's hand in an open misere, once the first trick is over. */
  shown: string[] | null;
};

const H = (seat: string) => `hand:${seat}`;
const W = (seat: string) => `won:${seat}`;
const record = <T>(keys: readonly string[], f: (s: string) => T): By<T> => Object.fromEntries(keys.map((s) => [s, f(s)]));
const sidesOf = (seats: readonly string[]): By<string> => (seats.length === 4 ? teams.split(seats, TEAMS) : record(seats, (s) => s));
/** The deal moves one seat to the left each hand, and the seat to the dealer's left bids first. */
const firstOf = (st: Pick<State, 'seats' | 'handNo'>) => st.seats[st.handNo % st.seats.length];
const dealerOf = (st: Pick<State, 'seats' | 'handNo'>) => st.seats[(st.handNo + st.seats.length - 1) % st.seats.length];
const outOf = (st: Pick<State, 'seats' | 'bidder' | 'bid'>) =>
  st.seats.length === 4 && st.bidder !== null && st.bid !== null && isMisere(st.bid) ? st.seats[(st.seats.indexOf(st.bidder) + 2) % 4] : null;
/** Whoever plays this hand, clockwise. */
const playersOf = (st: Pick<State, 'seats' | 'bidder' | 'bid'>) => st.seats.filter((s) => s !== outOf(st));
const RULES: BiddingRules = { bids: BIDS, passIsOut: true };

/** How to read the cards. With trumps the joker is the highest, then the right and left bowers. Without them it has the suit it was given, as the
 * highest card of it, or none. Before a bid is won the cards are sorted as if there were no trumps. */
function reading(st: Pick<State, 'bid' | 'jokerSuit' | 'ledAs'>): TrickCards & { suit(card: string): string; compare(a: string, b: string): number } {
  const trump = st.bid && trumpOf(st.bid);
  if (trump) return trumps({ suit: trump, top: [joker, ...playingCards.bowers(trump)] });
  const cards = trumps({ top: [joker] });
  const named = st.jokerSuit;
  if (!named) return { ...cards, named: st.ledAs ?? undefined };
  const suit = (card: string) => (card === joker ? named : cards.suit(card));
  const group = (card: string) => (suits as readonly string[]).indexOf(suit(card));
  return { suit, rank: cards.rank, compare: (a, b) => group(a) - group(b) || cards.rank(a) - cards.rank(b) };
}
/** True while the joker belongs to no suit: nobody has trumps, and the bidder didn't give it one. */
const looseJoker = (st: Pick<State, 'bid' | 'jokerSuit'>) => st.bid !== null && trumpOf(st.bid) === null && st.jokerSuit === null;
const ledSuit = (st: State) => (st.zones.trick.length ? (st.ledAs ?? reading(st).suit(st.zones.trick[0])) : null);
const isOpen = (st: State) => st.phase === 'play' && st.bid === OPEN_MISERE && st.tricksDone > 0;

function turnOf(st: State): string | null {
  if (st.phase === 'over') return null;
  if (st.phase === 'bid') return bidding.turn(st.seats, firstOf(st), st.calls, RULES);
  if (st.phase === 'lay') return st.bidder;
  return tricks.turn(playersOf(st), st.leader, st.zones.trick.length);
}

function deal(from: Pick<State, 'seats' | 'house' | 'handNo' | 'scores' | 'lastHand'>, rng: Rng): State {
  const { seats } = from;
  let d = deck.shuffle(deck.create(packFor(seats.length)), rng);
  const z = zones.create([...seats.map(H), 'trick', ...seats.map(W), 'kitty', 'laid']);
  for (const [zone, n] of [...seats.map((s) => [H(s), HAND] as const), ['kitty', KITTY]] as const) {
    const r = deck.draw(d, n);
    [d, z[zone]] = [r.deck, r.drawn];
  }
  return { ...from, zones: z, phase: 'bid', calls: [], bidder: null, bid: null, picked: [], jokerSuit: null, ledAs: null, suitsLed: [], leader: firstOf(from), tricksDone: 0, lastTrick: null, won: [] };
}

/** Everything `seat` may say now. */
function callsFor(st: State, seat: SeatId): string[] {
  if (st.phase !== 'bid') return [];
  const stands = bidding.standing(st.calls)?.bid;
  return bidding.legal(st.seats, firstOf(st), st.calls, RULES, seat).filter((c) => !isMisere(c) || (st.house.misere && (c === OPEN_MISERE || (stands !== undefined && levelOf(stands) === 7))));
}

/** May the bidder still give the joker a suit? Only before the first card is led. */
const mayName = (st: State, seat: SeatId) => st.phase === 'play' && seat === st.bidder && turnOf(st) === seat && st.tricksDone === 0 && st.zones.trick.length === 0 && looseJoker(st) && st.zones[H(seat)].includes(joker);

/** The suits a loose joker may be led as, or `[undefined]` when it needs none because it is the last card. */
const leadsAs = (st: State, seat: SeatId): (string | undefined)[] => (st.zones[H(seat)].length === 1 ? [undefined] : suits.filter((s) => !st.suitsLed.includes(s)));

/** Why `seat` may not play `card` now, or null when it may. */
function playError(st: State, seat: SeatId, card: string, as: string | undefined): string | null {
  if (turnOf(st) !== seat) return 'It is not your turn to play a card.';
  const mine = st.zones[H(seat)];
  if (!hand.has(mine, card)) return `You do not hold ${name(card)}.`;
  const cards = reading(st);
  const loose = looseJoker(st);
  if (!st.zones.trick.length) {
    if (card !== joker || !loose) return as === undefined ? null : 'Only a joker with no suit is led as one.';
    const may = leadsAs(st, seat);
    if (may.includes(as)) return null;
    if (!may.length) return 'All four suits have been led, so the joker can only be led to the last trick.';
    return as === undefined ? 'Say which suit you lead the joker as.' : may[0] === undefined ? 'The last card needs no suit.' : `${SUIT_WORD[as] ? `A ${SUIT_WORD[as].slice(0, -1)} has been led already` : 'That is not a suit'}, so lead the joker as another suit.`;
  }
  if (as !== undefined) return 'Only the card that leads a trick says its suit.';
  const led = tricks.mustFollow(mine, st.zones.trick, cards);
  if (led) return cards.suit(card) === led ? null : `You must follow suit: play one of your ${SUIT_WORD[led]}.${followsToo(mine, led, st)}`;
  if (loose && isMisere(st.bid!) && card !== joker && mine.includes(joker)) return 'In a misère you must play the joker when you can’t follow suit.';
  return null;
}
/** A reminder when a card in the hand belongs to a suit that is not printed on it. */
function followsToo(mine: readonly string[], led: string, st: State): string {
  const cards = reading(st);
  const odd = mine.find((c) => cards.suit(c) === led && playingCards.suit(c) !== led);
  return odd ? ` ${name(odd)[0].toUpperCase()}${name(odd).slice(1)} is one of them.` : '';
}

function parse(move: unknown): Move | string {
  if (move === null || typeof move !== 'object' || Array.isArray(move)) return 'That is not a move in 500: send a call or a card.';
  const { kind, card, cards, call, suit, ...rest } = move as { [key: string]: unknown };
  if (Object.keys(rest).length) return 'That move says more than it should.';
  const isCard = (c: unknown): c is string => typeof c === 'string' && packFor(4).includes(c);
  const isSuit = (s: unknown): s is string => (suits as readonly unknown[]).includes(s);
  switch (kind) {
    case 'call':
      return typeof call === 'string' ? { kind, call } : 'Say what you call: a bid, or pass.';
    case 'lay':
      return Array.isArray(cards) && cards.length === KITTY && cards.every(isCard) && new Set(cards).size === KITTY ? { kind, cards: cards as [string, string, string] } : 'Lay three different cards away.';
    case 'name':
      return isSuit(suit) ? { kind, suit } : 'Name one of the four suits for the joker.';
    case 'play':
      if (!isCard(card)) return 'That is not a card in a 500 pack.';
      if (suit === undefined) return { kind, card };
      return isSuit(suit) ? { kind, card, suit } : 'That is not a suit.';
    default:
      return '500 has four moves: call, lay three cards away, give the joker a suit, or play a card.';
  }
}

const fail = (error: string): MoveResult<State> => ({ ok: false, error });
const takenBy = (st: State) => record(st.seats, (s) => st.zones[W(s)].length / playersOf(st).length);

function dealNext(st: State, lastHand: HandResult | null, scores: By<number>, events: GameEvent[], rng: Rng): State {
  const next = deal({ seats: st.seats, house: st.house, handNo: st.handNo + 1, scores, lastHand }, rng);
  events.push({ type: 'five-hundred.deal', hand: next.handNo + 1, dealer: dealerOf(next) });
  return next;
}

function scoreHand(st: State, events: GameEvent[], rng: Rng): State {
  const [bidder, bid] = [st.bidder!, st.bid!];
  const sides = sidesOf(st.seats);
  const side = sides[bidder];
  const count = takenBy(st);
  const bySide = (x: string) => st.seats.reduce((n, s) => n + (sides[s] === x ? count[s] : 0), 0);
  const all = Object.keys(st.scores);
  const points = record(all, (x) => (x === side ? bidPoints(bid, bySide(x)) : isMisere(bid) ? 0 : bySide(x) * TRICK));
  const result: HandResult = { hand: st.handNo + 1, bidder, side, bid, taken: bySide(side), made: made(bid, bySide(side)), points };
  const scores = record(all, (x) => st.scores[x] + points[x]);
  events.push({ type: 'five-hundred.hand-scored', result, scores });
  // Only a bid that is made wins the game. Tricks taken against one count, and never win it.
  const others = all.filter((x) => x !== side);
  const best = Math.max(...others.map((x) => scores[x]));
  const won = result.made && scores[side] >= TARGET ? [side] : scores[side] <= -TARGET ? others.filter((x) => scores[x] === best) : null;
  if (!won) return dealNext(st, result, scores, events, rng);
  events.push({ type: 'five-hundred.game-over', won, scores });
  return { ...st, phase: 'over', scores, lastHand: result, won };
}

function makeCall(st: State, seat: SeatId, call: string, rng: Rng): MoveResult<State> {
  if (st.phase !== 'bid') return fail('The bidding is over for this hand.');
  if (turnOf(st) !== seat) return fail('It is not your turn to bid.');
  if (!callsFor(st, seat).includes(call)) {
    if (isMisere(call) && !st.house.misere) return fail('This table plays without misère bids.');
    if (call === MISERE && BIDS.indexOf(bidding.standing(st.calls)?.bid ?? '') < BIDS.indexOf(MISERE)) return fail('Misère may be bid only over a bid of seven.');
    return fail(BIDS.includes(call) ? 'Bid higher than the bid that stands, or pass.' : 'That is not a bid in 500.');
  }
  const calls = [...st.calls, { seat, call }];
  const events: GameEvent[] = [{ type: 'five-hundred.call', seat, call }];
  // The others have heard it, so no call can be taken back.
  const next: State = { ...st, calls };
  if (turnOf(next) !== null) return { ok: true, state: next, events, reveal: true };
  const won = bidding.standing(calls);
  if (!won) {
    events.push({ type: 'five-hundred.thrown-in', hand: st.handNo + 1 });
    return { ok: true, state: dealNext(st, st.lastHand, st.scores, events, rng), events, reveal: true };
  }
  events.push({ type: 'five-hundred.took-kitty', seat: won.seat, bid: won.bid });
  const z = { ...st.zones, [H(won.seat)]: [...st.zones[H(won.seat)], ...st.zones.kitty], kitty: [] };
  return { ok: true, state: { ...next, zones: z, phase: 'lay', bidder: won.seat, bid: won.bid, leader: won.seat, picked: st.zones.kitty }, events, reveal: true };
}

function layAway(st: State, seat: SeatId, cards: string[]): MoveResult<State> {
  if (st.phase !== 'lay') return fail('Only a player who has just taken the kitty lays cards away.');
  if (turnOf(st) !== seat) return fail('Whoever won the bidding lays cards away, not you.');
  const done = kitty.discard(st.zones[H(seat)], cards, KITTY);
  if (!done) return fail('Lay away three cards that you hold.');
  // Which cards they were is not said: only the bidder knows. Taking them back would show a partner second thoughts, so it is final too.
  return { ok: true, state: { ...st, zones: { ...st.zones, [H(seat)]: done.hand, laid: done.kitty }, phase: 'play', picked: [] }, events: [{ type: 'five-hundred.laid-away', seat }], reveal: true };
}

function playCard(st: State, seat: SeatId, card: string, as: string | undefined, rng: Rng): MoveResult<State> {
  const players = playersOf(st);
  let z = zones.move(st.zones, card, 'trick');
  let next: State = { ...st, zones: z };
  if (z.trick.length === 1) {
    next = { ...next, ledAs: as ?? null };
    const led = ledSuit(next)!;
    // A loose joker led to the last trick has no suit at all.
    if (!trumpOf(st.bid!) && (suits as readonly string[]).includes(led) && !st.suitsLed.includes(led)) next.suitsLed = [...st.suitsLed, led];
  }
  const events: GameEvent[] = [{ type: 'five-hundred.play', seat, card, ...(as ? { as } : {}) }];
  // A card taken back would tell a partner what no play may, so none can be.
  if (z.trick.length < players.length) return { ok: true, state: next, events, reveal: true };
  const cards = tricks.plays(players, st.leader, z.trick);
  const winner = cards[tricks.winner(z.trick, reading(next))].seat;
  for (const { card: c } of cards) z = zones.move(z, c, W(winner));
  next = { ...next, zones: z, ledAs: null, leader: winner, tricksDone: st.tricksDone + 1, lastTrick: { cards, winner } };
  events.push({ type: 'five-hundred.trick-won', seat: winner, cards: cards.map((c) => c.card), by: cards.map((c) => c.seat) });
  // One trick settles a misere, so nobody plays the rest of it.
  const over = next.tricksDone === HAND || (isMisere(st.bid!) && winner === st.bidder);
  return { ok: true, state: over ? scoreHand(next, events, rng) : next, events, reveal: true };
}

function legalMoves(st: State, seat: SeatId): Move[] {
  if (turnOf(st) !== seat) return [];
  if (st.phase === 'bid') return callsFor(st, seat).map((call) => ({ kind: 'call', call }));
  const mine = [...st.zones[H(seat)]].sort(reading(st).compare);
  if (st.phase === 'lay') {
    const out: Move[] = [];
    for (let i = 0; i < mine.length; i++) for (let j = i + 1; j < mine.length; j++) for (let k = j + 1; k < mine.length; k++) out.push({ kind: 'lay', cards: [mine[i], mine[j], mine[k]] });
    return out;
  }
  const leading = !st.zones.trick.length;
  const plays = mine.flatMap((card): Move[] => {
    if (leading && card === joker && looseJoker(st)) return leadsAs(st, seat).map((suit) => ({ kind: 'play', card, ...(suit ? { suit } : {}) }));
    return playError(st, seat, card, undefined) ? [] : [{ kind: 'play', card }];
  });
  return mayName(st, seat) ? [...plays, ...suits.map((suit): Move => ({ kind: 'name', suit }))] : plays;
}

/** Hands the bot its own seat's view and the tricks already played, never the state, so it cannot see another hand, its partner's included. */
function botMove(st: State, seat: SeatId, rng: Rng, difficulty: BotDifficulty = 'normal'): Move {
  const view = fiveHundred.projectView(st, seat);
  const played = st.phase === 'play' ? tricks.finished(playersOf(st), (s) => st.zones[W(s)], reading({ ...st, ledAs: null })) : [];
  return chooseMove({ ...view, tricks: played }, seat, st.phase === 'lay' ? [] : legalMoves(st, seat), rng, difficulty);
}

const fiveHundred: Game<State, Move, View> = {
  id: 'five-hundred',
  name: '500',
  minSeats: 3,
  maxSeats: 4,
  options: OPTIONS,
  setup({ seats, rng, options }) {
    if (seats.length !== 3 && seats.length !== 4) throw new Error('500 needs three or four seats.');
    const sides = [...new Set(Object.values(sidesOf(seats)))];
    return deal({ seats: [...seats], house: { misere: options?.misere !== false }, handNo: 0, scores: record(sides, () => 0), lastHand: null }, rng);
  },
  activeSeats(st) {
    const turn = turnOf(st);
    return turn === null ? [] : [turn];
  },
  getLegalMoves: legalMoves,
  applyMove(st, seat, move, rng) {
    if (st.phase === 'over') return fail('The game is over, so no more cards can be played.');
    if (!st.seats.includes(seat)) return fail('You are not seated at this table.');
    const m = parse(move);
    if (typeof m === 'string') return fail(m);
    if (m.kind === 'call') return makeCall(st, seat, m.call, rng);
    if (m.kind === 'lay') return layAway(st, seat, m.cards);
    if (st.phase === 'bid') return fail('Cards cannot be played until the bidding is over.');
    if (st.phase === 'lay') return fail('Cards cannot be played until three have been laid away.');
    if (seat === outOf(st)) return fail('Your partner is playing a misère, so you sit this hand out.');
    if (m.kind === 'name') {
      if (!mayName(st, seat)) return fail('Only a bidder who holds the joker may give it a suit, before the first card is led and when there are no trumps.');
      return { ok: true, state: { ...st, jokerSuit: m.suit }, events: [{ type: 'five-hundred.named-joker', seat, suit: m.suit }], reveal: true };
    }
    const err = playError(st, seat, m.card, m.suit);
    return err ? fail(err) : playCard(st, seat, m.card, m.suit, rng);
  },
  projectView(st, seat) {
    // Named one by one, so nothing added to the state is shown by accident.
    const { seats, house, phase, handNo, calls, bidder, bid, jokerSuit, ledAs, suitsLed, leader, tricksDone, lastTrick, lastHand, scores, won, zones: z } = st;
    const cards = reading(st);
    return {
      seats, house, phase, handNo, calls, bidder, bid, jokerSuit, ledAs, suitsLed, leader, tricksDone, lastTrick, lastHand, scores, won,
      dealer: dealerOf(st),
      sides: sidesOf(seats),
      hand: seat !== null && seats.includes(seat) ? [...z[H(seat)]].sort(cards.compare) : [],
      handSizes: record(seats, (s) => z[H(s)].length),
      trick: tricks.plays(playersOf(st), leader, z.trick),
      led: ledSuit(st),
      trump: bid && trumpOf(bid),
      turn: turnOf(st),
      out: outOf(st),
      taken: takenBy(st),
      picked: kitty.seen(st.picked, bidder, seat),
      laid: kitty.seen(z.laid, bidder, seat),
      shown: isOpen(st) ? [...z[H(bidder!)]].sort(cards.compare) : null,
    };
  },
  computeBotMove: (st, seat, rng, difficulty) => botMove(st, seat, rng, difficulty),
  handleAbandon: (st) => st,
  outcome(st): Outcome | null {
    if (st.phase !== 'over') return null;
    return st.seats.length === 4 ? teams.outcome(sidesOf(st.seats), st.won, st.scores) : { winners: st.won, scores: st.scores };
  },
  teams: (st) => (st.seats.length === 4 ? sidesOf(st.seats) : {}),
  // Partners don't see each other's cards and may not talk in private, so there is no `secretAudiences` and no `teamChat`.
  secretsFor: (st, viewer) => [
    ...st.seats.filter((s) => s !== viewer && !(s === st.bidder && isOpen(st))).flatMap((s) => st.zones[H(s)]),
    ...st.zones.kitty,
    ...(viewer !== null && viewer === st.bidder ? [] : st.zones.laid),
  ],
};

export default fiveHundred;
