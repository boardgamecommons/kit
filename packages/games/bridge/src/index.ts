// Contract bridge for two pairs. Pure rules: a card lies in one tabletop zone, or in `played` once its trick is over, and state is plain JSON.
// Zones: `hand:<seat>` and `trick` (in play order, led by `leader`).
import type { BotDifficulty, Game, GameEvent, GameOption, MoveResult, Outcome, Rng, SeatId } from '@boardgamecommons/core';
import { bidding, deck, hand, playingCards, teams, tricks, trumps, zones } from '@boardgamecommons/tabletop';
import type { BiddingRules, Call, Play, Zones } from '@boardgamecommons/tabletop';
import { chooseMove } from './bot.ts';
import { BIDS, LONGEST, RUBBER, TEAMS, UNFINISHED, boardVulnerable, duplicate, honours, isBid, rubber, strainOf, trumpOf, type Contract } from './score.ts';
import { listen, words } from './system.ts';

const { ids: ALL, name, compare } = playingCards;
const SUIT_ONE: Record<string, string> = { C: 'club', D: 'diamond', S: 'spade', H: 'heart' };
const TRICKS = 13;

const HANDS: Record<string, number> = { four: 4, eight: 8, sixteen: 16 };
const OPTIONS: GameOption[] = [
  { id: 'scoring', label: 'Scoring', kind: 'choice', choices: [{ value: 'duplicate', label: 'Duplicate' }, { value: 'rubber', label: 'Rubber' }], default: 'duplicate' },
  { id: 'hands', label: 'Hands, at duplicate', kind: 'choice', choices: [{ value: 'four', label: '4' }, { value: 'eight', label: '8' }, { value: 'sixteen', label: '16' }], default: 'four' },
];

/** How this table plays, fixed at setup. A rubber ends when a side has two games, whatever `hands` says. */
export type House = { rubber: boolean; hands: number };
/** `review`: the hand is over and lies open until everyone is ready for the next. */
export type Phase = 'bid' | 'play' | 'review' | 'over';
export type Move = { kind: 'call'; call: string } | { kind: 'play'; card: string } | { kind: 'next' };
type By<T> = { [key: string]: T };
export type LastTrick = { cards: Play[]; winner: string };
export type HandResult = {
  /** The hand's number, from 1. */
  hand: number;
  /** Null when everyone passed. */
  contract: Contract | null;
  declarer: string | null;
  side: string | null;
  /** Tricks declarer's side took. */
  taken: number;
  /** What each side scored for the hand, honours and the end of a rubber included. */
  points: By<number>;
  honours: { seat: string; points: number }[];
  /** Points towards a game, at rubber bridge. */
  below: number;
  /** What the end of the rubber was worth, and to whom. */
  bonus: { side: string; points: number } | null;
};
export type State = {
  seats: string[];
  house: House;
  zones: Zones;
  phase: Phase;
  handNo: number;
  calls: Call[];
  contract: Contract | null;
  declarer: string | null;
  /** The sides that are vulnerable in this hand. */
  vulnerable: string[];
  leader: string;
  /** The finished tricks of this hand, in order. Players see only the last until the hand is over. */
  played: LastTrick[];
  /** Games won and points towards the next, by side. Only rubber bridge uses them. */
  games: By<number>;
  below: By<number>;
  scores: By<number>;
  results: HandResult[];
  /** Who has seen enough of the hand that is over. */
  ready: string[];
  /** The sides that won, once it is over: both when they are level. */
  won: string[];
};
export type View = Omit<State, 'zones' | 'played'> & {
  dealer: string;
  sides: By<string>;
  dummy: string | null;
  hand: string[];
  handSizes: By<number>;
  /** Dummy's cards, for everyone, once the first card is led. */
  shown: string[] | null;
  trick: Play[];
  led: string | null;
  trump: string | null;
  /** Whose call or card is next. For dummy's card it is declarer who plays. */
  turn: string | null;
  tricksDone: number;
  lastTrick: LastTrick | null;
  /** Tricks taken this hand. */
  taken: By<number>;
  /** Every hand as it was dealt, and the tricks in order, once the hand is over. */
  review: { hands: By<string[]>; tricks: LastTrick[] } | null;
};

const H = (seat: string) => `hand:${seat}`;
const record = <T>(keys: readonly string[], f: (s: string) => T): By<T> => Object.fromEntries(keys.map((s) => [s, f(s)]));
const sidesOf = (seats: readonly string[]): By<string> => teams.split(seats, TEAMS);
const sideOf = (st: Pick<State, 'seats'>, seat: string): string => TEAMS[st.seats.indexOf(seat) % 2];
const other = (side: string): string => (side === TEAMS[0] ? TEAMS[1] : TEAMS[0]);
/** The first player sits South and the rest go round clockwise. North deals the first hand, as on the first board of a set. */
const dealerOf = (st: Pick<State, 'seats' | 'handNo'>) => st.seats[(st.handNo + 2) % 4];
const across = (st: Pick<State, 'seats'>, seat: string) => st.seats[(st.seats.indexOf(seat) + 2) % 4];
const dummyOf = (st: Pick<State, 'seats' | 'declarer'>) => (st.declarer === null ? null : across(st, st.declarer));
const rulesOf = (st: Pick<State, 'seats'>): BiddingRules => ({ bids: BIDS, sides: sidesOf(st.seats) });
const cardsOf = (st: Pick<State, 'contract'>) => trumps({ suit: st.contract && trumpOf(st.contract.bid) });
/** Dummy goes down once the first card has been led. */
const isDown = (st: State) => st.phase === 'play' && st.played.length + st.zones.trick.length > 0;
const isOpen = (st: State) => st.phase === 'review' || st.phase === 'over';

/** Whose call or card is next, dummy's included. */
function turnOf(st: State): string | null {
  if (isOpen(st)) return null;
  if (st.phase === 'bid') return bidding.turn(st.seats, dealerOf(st), st.calls, rulesOf(st));
  return tricks.turn(st.seats, st.leader, st.zones.trick.length);
}
/** Who makes that call or plays that card. */
function actorOf(st: State): string | null {
  const turn = turnOf(st);
  return turn !== null && turn === dummyOf(st) ? st.declarer : turn;
}

type Kept = Pick<State, 'seats' | 'house' | 'handNo' | 'games' | 'below' | 'scores' | 'results'>;
function deal({ seats, house, handNo, games, below, scores, results }: Kept, rng: Rng): State {
  let d = deck.shuffle(deck.create(ALL), rng);
  const z = zones.create([...seats.map(H), 'trick']);
  for (const s of seats) {
    const r = deck.draw(d, TRICKS);
    [d, z[H(s)]] = [r.deck, r.drawn];
  }
  // At rubber bridge a side is vulnerable once it has a game.
  const vulnerable = house.rubber ? TEAMS.filter((s) => games[s] > 0) : boardVulnerable(handNo);
  return { seats, house, handNo, games, below, scores, results, zones: z, phase: 'bid', calls: [], contract: null, declarer: null, vulnerable, leader: dealerOf({ seats, handNo }), played: [], ready: [], won: [] };
}

const callsFor = (st: State, seat: SeatId): string[] => (st.phase === 'bid' ? bidding.legal(st.seats, dealerOf(st), st.calls, rulesOf(st), seat) : []);

/** Every hand as it was dealt. */
const dealtTo = (st: State, seat: string): string[] => [...st.zones[H(seat)], ...st.played.flatMap((t) => t.cards.filter((p) => p.seat === seat).map((p) => p.card))].sort(compare);
const takenBy = (st: State) => record(st.seats, (s) => st.played.filter((t) => t.winner === s).length);

/** Why the next card may not be `card`, or null when it may. */
function playError(st: State, card: string): string | null {
  const turn = turnOf(st)!;
  const mine = st.zones[H(turn)];
  if (!hand.has(mine, card)) return turn === st.declarer || turn !== dummyOf(st) ? `You do not hold ${name(card)}.` : `Dummy does not hold ${name(card)}.`;
  const led = tricks.mustFollow(mine, st.zones.trick, playingCards);
  return led && playingCards.suit(card) !== led ? `${turn === dummyOf(st) ? 'Dummy' : 'You'} must follow suit: play a ${SUIT_ONE[led]}.` : null;
}

function parse(move: unknown): Move | string {
  if (move === null || typeof move !== 'object' || Array.isArray(move)) return 'That is not a move in bridge: send a call or a card.';
  const { kind, call, card, ...rest } = move as By<unknown>;
  if (!Object.keys(rest).length) {
    if (kind === 'call' && card === undefined) return typeof call === 'string' ? { kind, call } : 'Say what you call: a bid, pass, double or redouble.';
    if (kind === 'play' && call === undefined) return typeof card === 'string' && ALL.includes(card) ? { kind, card } : 'That is not a card in the pack.';
    if (kind === 'next' && call === undefined && card === undefined) return { kind };
  }
  return 'Bridge has three moves: call, play a card, or go on to the next hand.';
}
const fail = (error: string): MoveResult<State> => ({ ok: false, error });

/** Ends the hand: scores it, and the game with it when it was the last. */
function finish(st: State, events: GameEvent[]): State {
  const none = () => record(TEAMS, () => 0);
  const points = none();
  const side = st.declarer && sideOf(st, st.declarer);
  const count = takenBy(st);
  const taken = side ? st.seats.reduce((n, s) => n + (sideOf(st, s) === side ? count[s] : 0), 0) : 0;
  let { games, below } = st;
  const held: HandResult['honours'] = [];
  let [low, bonus]: [number, HandResult['bonus']] = [0, null];
  if (side && st.contract) {
    const vulnerable = st.vulnerable.includes(side);
    if (st.house.rubber) {
      const r = rubber(st.contract, vulnerable, taken);
      low = r.below;
      points[side] += r.below + r.above;
      points[other(side)] += r.against;
      for (const seat of st.seats) {
        const worth = honours(dealtTo(st, seat), trumpOf(st.contract.bid));
        if (!worth) continue;
        held.push({ seat, points: worth });
        points[sideOf(st, seat)] += worth;
      }
      below = { ...below, [side]: below[side] + low };
      // A game wipes out what the other side had towards theirs.
      if (below[side] >= 100) [games, below] = [{ ...games, [side]: games[side] + 1 }, none()];
    } else {
      const n = duplicate(st.contract, vulnerable, taken);
      points[n < 0 ? other(side) : side] += Math.abs(n);
    }
  }
  const winner = TEAMS.find((s) => games[s] === 2);
  const last = st.house.rubber ? winner !== undefined || st.handNo + 1 === LONGEST : st.handNo + 1 === st.house.hands;
  if (st.house.rubber && winner) bonus = { side: winner, points: RUBBER[games[other(winner)] ? 0 : 1] };
  else if (st.house.rubber && last) {
    const only = (what: By<number>) => TEAMS.find((s) => what[s] > 0 && !what[other(s)]);
    const [game, part] = [only(games), only(below)];
    // Both may fall to the same side, or one to each. The bigger is told, and both count.
    if (game) bonus = { side: game, points: UNFINISHED.game + (part === game ? UNFINISHED.part : 0) };
    else if (part) bonus = { side: part, points: UNFINISHED.part };
    if (game && part && part !== game) points[part] += UNFINISHED.part;
  }
  if (bonus) points[bonus.side] += bonus.points;
  const result: HandResult = { hand: st.handNo + 1, contract: st.contract, declarer: st.declarer, side, taken, points, honours: held, below: low, bonus };
  const scores = record(TEAMS, (s) => st.scores[s] + points[s]);
  events.push({ type: 'bridge.hand-scored', result, scores });
  const next: State = { ...st, phase: 'review', games, below, scores, results: [...st.results, result], ready: [] };
  if (!last) return next;
  const best = Math.max(...Object.values(scores));
  const won = TEAMS.filter((s) => scores[s] === best);
  events.push({ type: 'bridge.game-over', won, scores });
  return { ...next, phase: 'over', won };
}

function makeCall(st: State, seat: SeatId, call: string): MoveResult<State> {
  if (st.phase !== 'bid') return fail('The auction is over for this hand.');
  if (turnOf(st) !== seat) return fail('It is not your turn to call.');
  if (!callsFor(st, seat).includes(call)) {
    if (call === 'double') return fail('You may double only a bid by the other pair that has not been doubled.');
    if (call === 'redouble') return fail('You may redouble only when the other pair has doubled your side’s bid.');
    return fail(BIDS.includes(call) ? 'Bid higher than the bid that stands, or pass.' : 'That is not a call in bridge.');
  }
  const calls = [...st.calls, { seat, call }];
  // Everyone may know what a call means in the system the bots play.
  const events: GameEvent[] = [{ type: 'bridge.call', seat, call, says: words(listen(calls.map((c) => c.call)).said.at(-1)!) }];
  // The others have heard it, so no call can be taken back.
  const next: State = { ...st, calls };
  if (turnOf(next) !== null) return { ok: true, state: next, events, reveal: true };
  const stands = bidding.standing(calls);
  if (!stands) {
    events.push({ type: 'bridge.passed-out', hand: st.handNo + 1 });
    return { ok: true, state: finish(next, events), events, reveal: true };
  }
  // Whoever of the pair first named the suit plays the hand.
  const side = sideOf(st, stands.seat);
  const declarer = calls.find((c) => isBid(c.call) && strainOf(c.call) === strainOf(stands.bid) && sideOf(st, c.seat) === side)!.seat;
  const contract: Contract = { bid: stands.bid, doubled: stands.doubled };
  events.push({ type: 'bridge.contract', declarer, dummy: across(st, declarer), ...contract });
  return { ok: true, state: { ...next, phase: 'play', contract, declarer, leader: tricks.turn(st.seats, declarer, 1) }, events, reveal: true };
}

function playCard(st: State, card: string): MoveResult<State> {
  const seat = turnOf(st)!;
  const z = zones.move(st.zones, card, 'trick');
  const events: GameEvent[] = [{ type: 'bridge.play', seat, card }];
  // A card taken back would tell a partner what no play may, so none can be.
  if (z.trick.length < 4) return { ok: true, state: { ...st, zones: z }, events, reveal: true };
  const cards = tricks.plays(st.seats, st.leader, z.trick);
  const winner = cards[tricks.winner(z.trick, cardsOf(st))].seat;
  const next: State = { ...st, zones: { ...z, trick: [] }, leader: winner, played: [...st.played, { cards, winner }] };
  events.push({ type: 'bridge.trick-won', seat: winner, cards: cards.map((c) => c.card), by: cards.map((c) => c.seat) });
  return { ok: true, state: next.played.length === TRICKS ? finish(next, events) : next, events, reveal: true };
}

function goOn(st: State, seat: SeatId, rng: Rng): MoveResult<State> {
  if (st.phase !== 'review') return fail('This hand is not over yet.');
  if (st.ready.includes(seat)) return fail('You are ready. The next hand is dealt when everyone is.');
  const ready = [...st.ready, seat];
  const events: GameEvent[] = [{ type: 'bridge.ready', seat }];
  if (ready.length < st.seats.length) return { ok: true, state: { ...st, ready }, events, reveal: true };
  const next = deal({ ...st, handNo: st.handNo + 1 }, rng);
  events.push({ type: 'bridge.deal', hand: next.handNo + 1, dealer: dealerOf(next), vulnerable: next.vulnerable });
  return { ok: true, state: next, events, reveal: true };
}

function legalMoves(st: State, seat: SeatId): Move[] {
  if (st.phase === 'review') return st.seats.includes(seat) && !st.ready.includes(seat) ? [{ kind: 'next' }] : [];
  if (st.phase === 'bid') return callsFor(st, seat).map((call) => ({ kind: 'call', call }));
  if (actorOf(st) !== seat) return [];
  return [...st.zones[H(turnOf(st)!)]].sort(compare).filter((c) => !playError(st, c)).map((card) => ({ kind: 'play', card }));
}

const bridge: Game<State, Move, View> = {
  id: 'bridge',
  name: 'Bridge',
  minSeats: 4,
  maxSeats: 4,
  options: OPTIONS,
  setup({ seats, rng, options }) {
    if (seats.length !== 4) throw new Error('Bridge needs four seats.');
    const zero = () => record(TEAMS, () => 0);
    const house = { rubber: options?.scoring === 'rubber', hands: HANDS[String(options?.hands ?? 'four')] };
    return deal({ seats: [...seats], house, handNo: 0, games: zero(), below: zero(), scores: zero(), results: [] }, rng);
  },
  activeSeats(st) {
    if (st.phase === 'review') return st.seats.filter((s) => !st.ready.includes(s));
    const actor = actorOf(st);
    return actor === null ? [] : [actor];
  },
  getLegalMoves: legalMoves,
  applyMove(st, seat, move, rng) {
    if (st.phase === 'over') return fail('The game is over, so no more cards can be played.');
    if (!st.seats.includes(seat)) return fail('You are not seated at this table.');
    const m = parse(move);
    if (typeof m === 'string') return fail(m);
    if (m.kind === 'next') return goOn(st, seat, rng);
    if (m.kind === 'call') return makeCall(st, seat, m.call);
    if (st.phase === 'bid') return fail('Cards cannot be played until the auction is over.');
    if (st.phase === 'review') return fail('This hand is over.');
    if (seat === dummyOf(st)) return fail('You are dummy: your partner plays your cards.');
    if (actorOf(st) !== seat) return fail('It is not your turn to play a card.');
    const err = playError(st, m.card);
    return err ? fail(err) : playCard(st, m.card);
  },
  projectView(st, seat) {
    // Named one by one, so nothing added to the state is shown by accident.
    const { seats, house, phase, handNo, calls, contract, declarer, vulnerable, leader, games, below, scores, results, ready, won, zones: z } = st;
    const dummy = dummyOf(st);
    return {
      seats, house, phase, handNo, calls, contract, declarer, vulnerable, leader, games, below, scores, results, ready, won, dummy,
      dealer: dealerOf(st),
      sides: sidesOf(seats),
      hand: seat !== null && seats.includes(seat) ? [...z[H(seat)]].sort(compare) : [],
      handSizes: record(seats, (s) => z[H(s)].length),
      shown: isDown(st) ? [...z[H(dummy!)]].sort(compare) : null,
      trick: tricks.plays(seats, leader, z.trick),
      led: z.trick.length ? playingCards.suit(z.trick[0]) : null,
      trump: contract && trumpOf(contract.bid),
      turn: turnOf(st),
      tricksDone: st.played.length,
      lastTrick: st.played.at(-1) ?? null,
      taken: takenBy(st),
      review: isOpen(st) ? { hands: record(seats, (s) => dealtTo(st, s)), tricks: st.played } : null,
    };
  },
  // The bot gets its own seat's view and the tricks already played, which everyone saw, and never the state.
  computeBotMove(st, seat, rng, difficulty: BotDifficulty = 'normal') {
    return chooseMove({ ...bridge.projectView(st, seat), played: st.played }, seat, legalMoves(st, seat), rng, difficulty);
  },
  handleAbandon: (st) => st,
  outcome: (st): Outcome | null => (st.phase === 'over' ? teams.outcome(sidesOf(st.seats), st.won, st.scores) : null),
  teams: (st) => sidesOf(st.seats),
  // Partners don't see each other's cards and may not talk in private, so there is no `secretAudiences` and no `teamChat`.
  secretsFor: (st, viewer) => (isOpen(st) ? [] : st.seats.filter((s) => s !== viewer && !(isDown(st) && s === dummyOf(st))).flatMap((s) => st.zones[H(s)])),
};

export default bridge;
