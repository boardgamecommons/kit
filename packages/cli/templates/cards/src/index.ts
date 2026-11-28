// Suit Streak: a small card game to change. 2-4 players, 3 cards each. On your turn play a card: it scores its
// value, doubled when its suit matches the card played just before. Then draw one. Most points wins.
// The cards come from src/cards.ts, which `bgc init` made from cards.csv.
import type { Game, GameEvent, MoveResult, SeatId } from '@boardgamecommons/core';
import { deck, hand } from '@boardgamecommons/tabletop';
import type { Deck } from '@boardgamecommons/tabletop';
import { CARDS, GAME_ID, GAME_NAME } from './cards.ts';

const HAND = 3;
const card = (id: string) => CARDS.find((c) => c.id === id)!;
const value = (id: string) => Number(card(id).fields.value);

type State = { seats: SeatId[]; turn: number; deck: Deck; hands: Record<SeatId, string[]>; last: string | null; scores: Record<SeatId, number> };
type Move = { kind: 'play'; card: string };

const points = (s: State, id: string) => value(id) * (s.last && card(s.last).fields.suit === card(id).fields.suit ? 2 : 1);
const over = (s: State) => s.seats.every((x) => s.hands[x].length === 0);

const game: Game<State, Move, any> = {
  id: GAME_ID,
  name: GAME_NAME,
  minSeats: 2,
  maxSeats: 4,
  setup({ seats, rng }) {
    let rest = deck.shuffle(deck.create(CARDS.map((c) => c.id)), rng);
    const hands: State['hands'] = {};
    for (const seat of seats) {
      const { deck: d, drawn } = deck.draw(rest, HAND);
      rest = d;
      hands[seat] = drawn;
    }
    return { seats: [...seats], turn: 0, deck: rest, hands, last: null, scores: Object.fromEntries(seats.map((x) => [x, 0])) };
  },
  activeSeats: (s) => (over(s) ? [] : [s.seats[s.turn]]),
  getLegalMoves: (s, seat) => (game.activeSeats(s).includes(seat) ? s.hands[seat].map((id) => ({ kind: 'play', card: id })) : []),
  applyMove(s, seat, move): MoveResult<State> {
    if (!hand.has(s.hands[seat] ?? [], move.card)) return { ok: false, error: 'That card is not in your hand.' };
    const gained = points(s, move.card);
    let hands = { ...s.hands, [seat]: hand.remove(s.hands[seat], move.card) };
    const events: GameEvent[] = [{ type: 'play', seat, card: move.card, points: gained }];
    const { deck: rest, drawn } = deck.draw(s.deck, 1);
    if (drawn.length) {
      hands = { ...hands, [seat]: hand.add(hands[seat], ...drawn) };
      events.push({ type: 'draw', seat, card: drawn[0], visibleTo: [seat] });
    }
    const next: State = { ...s, deck: rest, hands, last: move.card, scores: { ...s.scores, [seat]: s.scores[seat] + gained } };
    // The next player who still holds a card goes next.
    for (let i = 1; i <= s.seats.length; i++) {
      const t = (s.turn + i) % s.seats.length;
      if (next.hands[s.seats[t]].length) {
        next.turn = t;
        break;
      }
    }
    return { ok: true, state: next, events, reveal: drawn.length > 0 };
  },
  projectView: (s, seat) => ({
    hand: seat ? s.hands[seat] : [],
    handSizes: Object.fromEntries(s.seats.map((x) => [x, s.hands[x].length])),
    deckSize: deck.size(s.deck),
    last: s.last,
    scores: s.scores,
  }),
  // The bot plays the card that scores most now.
  computeBotMove: (s, seat) => game.getLegalMoves(s, seat).reduce((a, b) => (points(s, b.card) > points(s, a.card) ? b : a)),
  handleAbandon: (s) => s,
  outcome(s) {
    if (!over(s)) return null;
    const best = Math.max(...Object.values(s.scores));
    return { winners: s.seats.filter((x) => s.scores[x] === best), scores: s.scores };
  },
  // What the leak fuzzer must never find in a frame: other players' cards and the order of the deck.
  secretsFor: (s, viewer) => [...s.seats.filter((x) => x !== viewer).flatMap((x) => s.hands[x]), ...s.deck.cards],
};

export default game;
