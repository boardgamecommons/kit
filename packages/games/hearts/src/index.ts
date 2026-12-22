// Hearts for four seats. Pure rules: every card lives in one tabletop zone, state is plain JSON.
// Zones: `hand:<seat>`, `trick` (in play order, led by `leader`) and `won:<seat>` (tricks taken this hand).
import type { BotDifficulty, Game, GameEvent, MoveResult, Outcome, Rng, SeatId } from '@boardgamecommons/core';
import { deck, hand, zones } from '@boardgamecommons/tabletop';
import type { Zones } from '@boardgamecommons/tabletop';

const SUITS = ['C', 'D', 'S', 'H'];
const RANKS = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
const ALL = SUITS.flatMap((s) => RANKS.map((r) => r + s));
const DIRECTIONS = ['left', 'right', 'across', 'hold'] as const;
const OFFSET = { left: 1, right: 3, across: 2, hold: 0 };
const RANK_NAME = ['two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'jack', 'queen', 'king', 'ace'];
const SUIT_NAME: Record<string, string> = { C: 'clubs', D: 'diamonds', S: 'spades', H: 'hearts' };
const SUIT_ONE: Record<string, string> = { C: 'club', D: 'diamond', S: 'spade', H: 'heart' };

type Phase = 'pass' | 'play' | 'over';
type Dir = (typeof DIRECTIONS)[number];
type Move =
  | { kind: 'play'; card: string }
  | { kind: 'pass'; card: string }
  | { kind: 'pass'; cards: [string, string, string] };
type LastTrick = {
  cards: { seat: string; card: string }[];
  winner: string;
  points: number;
};
type State = {
  seats: string[];
  zones: Zones;
  phase: Phase;
  handNo: number;
  /** Cards each seat has picked to pass; they stay in its hand until all twelve are in. */
  picks: { [seat: string]: string[] };
  leader: string;
  tricksDone: number;
  broken: boolean;
  /** Most recently completed trick in the current hand, cleared on a fresh deal. */
  lastTrick: LastTrick | null;
  /** Totals from finished hands. */
  scores: { [seat: string]: number };
};
type View = {
  seats: string[];
  phase: Phase;
  handNo: number;
  passDir: Dir;
  hand: string[];
  picked: { [seat: string]: number };
  myPicks: string[];
  handSizes: { [seat: string]: number };
  trick: { seat: string; card: string }[];
  lastTrick: LastTrick | null;
  turn: string | null;
  leader: string;
  broken: boolean;
  tricksDone: number;
  scores: { [seat: string]: number };
  handPoints: { [seat: string]: number };
};

const suit = (c: string) => c.slice(-1);
const rank = (c: string) => RANKS.indexOf(c.slice(0, -1));
const points = (c: string) => (suit(c) === 'H' ? 1 : c === 'QS' ? 13 : 0);
const name = (c: string) => `the ${RANK_NAME[rank(c)]} of ${SUIT_NAME[suit(c)]}`;
const byCard = (a: string, b: string) => SUITS.indexOf(suit(a)) - SUITS.indexOf(suit(b)) || rank(a) - rank(b);
const passDir = (handNo: number): Dir => DIRECTIONS[handNo % 4];
const H = (seat: string) => `hand:${seat}`;
const W = (seat: string) => `won:${seat}`;
const sum = (cards: string[]) => cards.reduce((n, c) => n + points(c), 0);
const record = <T>(seats: string[], f: (s: string) => T): { [seat: string]: T } => Object.fromEntries(seats.map((s) => [s, f(s)]));

const turnOf = (st: State): string | null =>
  st.phase === 'play' ? st.seats[(st.seats.indexOf(st.leader) + st.zones.trick.length) % 4] : null;

function deal(seats: string[], rng: Rng, handNo: number, scores: State['scores']): State {
  let d = deck.shuffle(deck.create(ALL), rng);
  const z = zones.create([...seats.map(H), 'trick', ...seats.map(W)]);
  for (const s of seats) {
    const r = deck.draw(d, 13);
    d = r.deck;
    z[H(s)] = r.drawn;
  }
  const st: State = { seats, zones: z, phase: 'pass', handNo, picks: record(seats, () => []), leader: seats[0], tricksDone: 0, broken: false, lastTrick: null, scores };
  return passDir(handNo) === 'hold' ? startPlay(st) : st;
}

/** Whoever holds the two of clubs leads the hand. */
const startPlay = (st: State): State => ({
  ...st,
  phase: 'play',
  picks: record(st.seats, () => []),
  leader: st.seats.find((s) => hand.has(st.zones[H(s)], '2C')) ?? st.seats[0],
});

/** Why `seat` may not play `card` now, or null when it may. */
function playError(st: State, seat: SeatId, card: string): string | null {
  if (turnOf(st) !== seat) return 'It is not your turn to play a card.';
  const mine = st.zones[H(seat)];
  if (!hand.has(mine, card)) return `You do not hold ${name(card)}.`;
  const trick = st.zones.trick;
  if (trick.length === 0) {
    if (st.tricksDone === 0) return card === '2C' ? null : 'The first trick must be led with the two of clubs.';
    if (suit(card) === 'H' && !st.broken && mine.some((c) => suit(c) !== 'H')) return 'Hearts have not been broken yet.';
    return null;
  }
  const led = suit(trick[0]);
  if (suit(card) !== led && mine.some((c) => suit(c) === led)) return `You must follow suit: play a ${SUIT_ONE[led]}.`;
  if (st.tricksDone === 0 && points(card) > 0 && mine.some((c) => points(c) === 0))
    return 'You cannot play a heart or the queen of spades on the first trick unless you have no other card.';
  return null;
}

function passError(st: State, seat: SeatId, card: string): string | null {
  if (st.phase !== 'pass') return 'Passing is over for this hand: play a card instead.';
  if (st.picks[seat].length >= 3) return 'You have already picked your three cards to pass.';
  if (!hand.has(st.zones[H(seat)], card)) return `You do not hold ${name(card)}.`;
  if (st.picks[seat].includes(card)) return `You have already picked ${name(card)} to pass.`;
  return null;
}

function passCardsError(st: State, seat: SeatId, cards: string[]): string | null {
  if (st.phase !== 'pass') return 'Passing is over for this hand: play a card instead.';
  if (st.picks[seat].length >= 3) return 'You have already picked your three cards to pass.';
  if (st.picks[seat].length > 0) return 'Finish picking your remaining cards one at a time.';
  if (cards.length !== 3 || new Set(cards).size !== 3) return 'Choose three different cards to pass.';
  for (const card of cards) {
    if (!hand.has(st.zones[H(seat)], card)) return `You do not hold ${name(card)}.`;
  }
  return null;
}

function parse(move: unknown): Move | string {
  if (move === null || typeof move !== 'object' || Array.isArray(move)) return 'That is not a Hearts move: send a play or a pass with a card.';
  const { kind, card, cards } = move as { kind?: unknown; card?: unknown; cards?: unknown };
  if (kind !== 'play' && kind !== 'pass') return 'Hearts has only two moves: play a card, or pass cards while passing.';
  if (kind === 'pass' && cards !== undefined) {
    if (!Array.isArray(cards) || cards.length !== 3 || !cards.every((c): c is string => typeof c === 'string' && ALL.includes(c))) {
      return 'To pass, choose three cards from a standard deck.';
    }
    return { kind: 'pass', cards: [cards[0], cards[1], cards[2]] };
  }
  if (typeof card !== 'string' || !ALL.includes(card)) return 'That is not a card in a standard deck.';
  return kind === 'play' ? { kind: 'play', card } : { kind: 'pass', card };
}

const fail = (error: string): MoveResult<State> => ({ ok: false, error });

function resolvePass(st: State, events: GameEvent[]): State {
  const off = OFFSET[passDir(st.handNo)];
  let z = st.zones;
  st.seats.forEach((from, i) => {
    const to = st.seats[(i + off) % 4];
    for (const c of st.picks[from]) z = zones.move(z, c, H(to));
    events.push({ type: 'hearts.pass-received', seat: to, from, cards: st.picks[from], visibleTo: [to] });
  });
  events.push({ type: 'hearts.pass-done', direction: passDir(st.handNo) });
  return startPlay({ ...st, zones: z });
}

function scoreHand(st: State, events: GameEvent[], rng: Rng): { state: State; reveal: boolean } {
  const taken = record(st.seats, (s) => sum(st.zones[W(s)]));
  const moon = st.seats.find((s) => taken[s] === 26) ?? null;
  const added = record(st.seats, (s) => (moon === null ? taken[s] : s === moon ? 0 : 26));
  const scores = record(st.seats, (s) => st.scores[s] + added[s]);
  events.push({ type: 'hearts.hand-scored', hand: st.handNo + 1, points: added, moon, scores });
  if (Math.max(...Object.values(scores)) >= 100) {
    const best = Math.min(...Object.values(scores));
    events.push({ type: 'hearts.game-over', winners: st.seats.filter((s) => scores[s] === best), scores });
    return { state: { ...st, phase: 'over', scores }, reveal: false };
  }
  const next = deal(st.seats, rng, st.handNo + 1, scores);
  events.push({ type: 'hearts.deal', hand: next.handNo + 1, direction: passDir(next.handNo) });
  return { state: next, reveal: true };
}

function playCard(st: State, seat: SeatId, card: string, rng: Rng): MoveResult<State> {
  let z = zones.move(st.zones, card, 'trick');
  let next: State = { ...st, zones: z, broken: st.broken || suit(card) === 'H' };
  const events: GameEvent[] = [{ type: 'hearts.play', seat, card }];
  if (z.trick.length < 4) return { ok: true, state: next, events };
  const cards = z.trick;
  const led = suit(cards[0]);
  let best = 0;
  cards.forEach((c, i) => {
    if (suit(c) === led && rank(c) > rank(cards[best])) best = i;
  });
  const winner = st.seats[(st.seats.indexOf(st.leader) + best) % 4];
  const trickCards = cards.map((c, i) => ({ seat: st.seats[(st.seats.indexOf(st.leader) + i) % 4], card: c }));
  const trickPoints = sum(cards);
  for (const c of cards) z = zones.move(z, c, W(winner));
  next = { ...next, zones: z, leader: winner, tricksDone: st.tricksDone + 1, lastTrick: { cards: trickCards, winner, points: trickPoints } };
  events.push({ type: 'hearts.trick-won', seat: winner, cards, points: trickPoints });
  if (next.tricksDone < 13) return { ok: true, state: next, events };
  const scored = scoreHand(next, events, rng);
  return { ok: true, state: scored.state, events, reveal: scored.reveal };
}

function legalMoves(st: State, seat: SeatId): Move[] {
  if (!st.seats.includes(seat)) return [];
  const mine = [...st.zones[H(seat)]].sort(byCard);
  if (st.phase === 'pass') {
    if (st.picks[seat].length >= 3) return [];
    if (st.picks[seat].length > 0) return mine.filter((c) => !passError(st, seat, c)).map((card) => ({ kind: 'pass', card }));
    const combos: Move[] = [];
    for (let i = 0; i < mine.length; i++)
      for (let j = i + 1; j < mine.length; j++)
        for (let k = j + 1; k < mine.length; k++) combos.push({ kind: 'pass', cards: [mine[i], mine[j], mine[k]] });
    return combos;
  }
  if (st.phase === 'play') return mine.filter((c) => !playError(st, seat, c)).map((card) => ({ kind: 'play', card }));
  return [];
}

/** Passes the cards most likely to cost points; plays low, ducks the trick, and dumps the queen of spades when void. */
function botMove(st: State, seat: SeatId, rng: Rng, difficulty: BotDifficulty = 'normal'): Move {
  const qsPlayed = st.seats.some((s) => st.zones[W(s)].includes('QS')) || st.zones.trick.includes('QS');
  if (st.phase === 'pass') {
    const remaining = st.zones[H(seat)].filter((c) => !st.picks[seat].includes(c));
    if (difficulty === 'easy' && rng.next() < 0.45) {
      const shuffled = rng.shuffle(remaining);
      if (st.picks[seat].length === 0) {
        const pick3 = shuffled.slice(0, 3).sort(byCard);
        return { kind: 'pass', cards: [pick3[0], pick3[1], pick3[2]] };
      }
      return { kind: 'pass', card: shuffled[0] };
    }
    const suitCounts: Record<string, number> = { C: 0, D: 0, S: 0, H: 0 };
    for (const c of remaining) suitCounts[suit(c)]++;
    const danger = (c: string) => {
      if (c === 'QS') return 100;
      if (c === 'AS' || c === 'KS') return 90;
      if (suit(c) === 'H') return 50 + rank(c);
      if (difficulty === 'hard') {
        const s = suit(c);
        // Prefer creating a void in short minor suits so we can slough points early.
        const voidBonus = (s === 'C' || s === 'D') && suitCounts[s] <= 3 ? (4 - suitCounts[s]) * 18 : 0;
        return rank(c) + voidBonus;
      }
      return rank(c);
    };
    const ranked = [...remaining].sort((a, b) => danger(b) - danger(a) || byCard(a, b));
    if (st.picks[seat].length === 0) {
      const top3 = ranked.slice(0, 3).sort(byCard);
      return { kind: 'pass', cards: [top3[0], top3[1], top3[2]] };
    }
    return { kind: 'pass', card: ranked[0] };
  }
  const legal = legalMoves(st, seat);
  if (difficulty === 'easy' && legal.length > 1 && rng.next() < 0.4) {
    return legal[rng.int(legal.length)];
  }
  const cards = legal.map((m) => (m as { kind: 'play'; card: string }).card);
  const pick = (f: (c: string) => number) => cards.reduce((a, b) => (f(b) > f(a) ? b : a));
  const trick = st.zones.trick;
  let card: string;
  if (trick.length === 0) {
    const safe = cards.filter((c) => suit(c) !== 'H');
    const pool = safe.length ? safe : cards;
    if (difficulty === 'hard') {
      const avoidSpade = !qsPlayed && pool.some((c) => c === 'AS' || c === 'KS')
        ? pool.filter((c) => suit(c) !== 'S')
        : pool;
      const candidates = avoidSpade.length ? avoidSpade : pool;
      card = candidates.reduce((a, b) => (rank(b) < rank(a) ? b : a));
    } else {
      card = pool.reduce((a, b) => (rank(b) < rank(a) ? b : a));
    }
  } else {
    const led = suit(trick[0]);
    const following = cards.filter((c) => suit(c) === led);
    if (following.length) {
      const top = Math.max(...trick.filter((c) => suit(c) === led).map(rank));
      const under = following.filter((c) => rank(c) < top);
      const lastAndClean = trick.length === 3 && sum(trick) === 0;
      const safeHigh = following.filter((c) => c !== 'QS');
      if (under.length) {
        card = under.reduce((a, b) => (rank(b) > rank(a) ? b : a));
      } else if (lastAndClean && safeHigh.length) {
        card = safeHigh.reduce((a, b) => (rank(b) > rank(a) ? b : a));
      } else if (difficulty === 'hard' && trick.length === 3 && safeHigh.length) {
        // Forced to take points as last player: shed the highest safe card in this suit.
        card = safeHigh.reduce((a, b) => (rank(b) > rank(a) ? b : a));
      } else {
        card = following.reduce((a, b) => (rank(b) < rank(a) ? b : a));
      }
    } else {
      card = pick((c) => {
        if (c === 'QS') return 100;
        if (difficulty === 'hard' && !qsPlayed && (c === 'AS' || c === 'KS')) return 85 + rank(c);
        return suit(c) === 'H' ? 50 + rank(c) : rank(c);
      });
    }
  }
  return { kind: 'play', card };
}

const hearts: Game<State, Move, View> = {
  id: 'hearts',
  name: 'Hearts',
  minSeats: 4,
  maxSeats: 4,
  setup({ seats, rng }) {
    if (seats.length !== 4) throw new Error('Hearts needs exactly four seats.');
    return deal([...seats], rng, 0, record([...seats], () => 0));
  },
  activeSeats(st) {
    if (st.phase === 'over') return [];
    if (st.phase === 'pass') return st.seats.filter((s) => st.picks[s].length < 3);
    return [turnOf(st) as string];
  },
  getLegalMoves: legalMoves,
  applyMove(st, seat, move, rng) {
    if (st.phase === 'over') return fail('The game is over, so no more cards can be played.');
    if (!st.seats.includes(seat)) return fail('You are not seated at this table.');
    const m = parse(move);
    if (typeof m === 'string') return fail(m);
    if (m.kind === 'pass') {
      if ('cards' in m) {
        const err = passCardsError(st, seat, m.cards);
        if (err) return fail(err);
        const next: State = { ...st, picks: { ...st.picks, [seat]: [...m.cards] } };
        const events: GameEvent[] = [{ type: 'hearts.pass-pick', seat }];
        if (!st.seats.every((s) => next.picks[s].length === 3)) return { ok: true, state: next, events };
        return { ok: true, state: resolvePass(next, events), events, reveal: true };
      }
      const err = passError(st, seat, m.card);
      if (err) return fail(err);
      const next: State = { ...st, picks: { ...st.picks, [seat]: [...st.picks[seat], m.card] } };
      const events: GameEvent[] = [{ type: 'hearts.pass-pick', seat }];
      if (!st.seats.every((s) => next.picks[s].length === 3)) return { ok: true, state: next, events };
      return { ok: true, state: resolvePass(next, events), events, reveal: true };
    }
    if (st.phase === 'pass') return fail('Cards cannot be played yet: pick three cards to pass first.');
    const err = playError(st, seat, m.card);
    return err ? fail(err) : playCard(st, seat, m.card, rng);
  },
  projectView(st, seat) {
    const mine = seat !== null && st.seats.includes(seat);
    return {
      seats: st.seats,
      phase: st.phase,
      handNo: st.handNo,
      passDir: passDir(st.handNo),
      hand: mine ? [...st.zones[H(seat)]].sort(byCard) : [],
      picked: record(st.seats, (s) => st.picks[s].length),
      myPicks: mine ? st.picks[seat] : [],
      handSizes: record(st.seats, (s) => st.zones[H(s)].length),
      trick: st.zones.trick.map((card, i) => ({ seat: st.seats[(st.seats.indexOf(st.leader) + i) % 4], card })),
      lastTrick: st.lastTrick ?? null,
      turn: turnOf(st),
      leader: st.leader,
      broken: st.broken,
      tricksDone: st.tricksDone,
      scores: st.scores,
      handPoints: record(st.seats, (s) => sum(st.zones[W(s)])),
    };
  },
  computeBotMove: (st, seat, rng, difficulty) => botMove(st, seat, rng, difficulty),
  handleAbandon: (st) => st,
  outcome(st): Outcome | null {
    if (st.phase !== 'over') return null;
    const best = Math.min(...Object.values(st.scores));
    return { winners: st.seats.filter((s) => st.scores[s] === best), scores: st.scores };
  },
  // A hand plays all 52 cards into the public log, so from hand 2 on no card name is hidden; only who holds it is.
  secretsFor: (st, viewer) => st.seats.filter((s) => s !== viewer).flatMap((s) => st.zones[H(s)]),
};

export default hearts;
