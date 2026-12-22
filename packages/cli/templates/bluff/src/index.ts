// Salvage: a small bluffing game to change. Two to four crews, six cards each, numbered 1 to 6.
// Every round, all at once and in secret, choose one card and the wreck to send it to. Then everyone reveals. The highest card at a wreck
// hauls up its coins; crews that tie for highest get in each other's way, and the next highest wins. A wreck nobody visits gains a coin.
// After six rounds the richest crew wins.
import type { Game, GameEvent, MoveResult, Rng, SeatId } from '@boardgamecommons/core';
import { GAME_ID, GAME_NAME } from './id.ts';

export const ROUNDS = 6;
/** `haul` names the treasure, so the table can carry it to whoever wins it. */
export type Wreck = { haul: string; coins: number };
export type Play = { seat: SeatId; card: string; wreck: number; won: number; haul: string | null };
export type Move = { card: string; wreck: number };
export type State = {
  seats: SeatId[];
  round: number;
  hands: Record<SeatId, string[]>;
  /** What each crew has chosen this round. Secret until everyone has. */
  chosen: Record<SeatId, Move | null>;
  wrecks: Wreck[];
  deck: Wreck[];
  coins: Record<SeatId, number>;
  last: Play[];
};
export type View = Omit<State, 'hands' | 'chosen' | 'deck'> & { hand: string[]; mine: Move | null; ready: SeatId[]; handSizes: Record<SeatId, number> };

/** A card is named after its crew and number, such as s0-4. */
export const strength = (card: string): number => Number(card.slice(card.lastIndexOf('-') + 1));

/** Who hauls up a wreck: the highest card nobody else matched. */
export function winner(plays: { seat: SeatId; card: string }[]): SeatId | null {
  const alone = plays.filter((p) => plays.every((o) => o === p || strength(o.card) !== strength(p.card)));
  return alone.sort((a, b) => strength(b.card) - strength(a.card))[0]?.seat ?? null;
}

function resolve(s: State): { state: State; events: GameEvent[] } {
  const plays = s.seats.map((seat) => ({ seat, ...s.chosen[seat]!, won: 0, haul: null as string | null }));
  const coins = { ...s.coins };
  const deck = [...s.deck];
  const wrecks = s.wrecks.map((w, i) => {
    const here = plays.filter((p) => p.wreck === i);
    if (!here.length) return { ...w, coins: w.coins + 1 };
    const seat = winner(here);
    if (!seat) return w;
    Object.assign(here.find((p) => p.seat === seat)!, { won: w.coins, haul: w.haul });
    coins[seat] += w.coins;
    return deck.shift()!;
  });
  const hands = Object.fromEntries(s.seats.map((x) => [x, s.hands[x].filter((c) => c !== s.chosen[x]!.card)]));
  return {
    state: { ...s, round: s.round + 1, hands, chosen: Object.fromEntries(s.seats.map((x) => [x, null])), wrecks, deck, coins, last: plays },
    events: plays.map((p) => ({ type: 'reveal', ...p })),
  };
}

const deal = (rng: Rng): Wreck[] => rng.shuffle(Array.from({ length: 30 }, (_, i) => ({ haul: `h${i}`, coins: 1 + (i % 6) })));

const game: Game<State, Move, any> = {
  id: GAME_ID,
  name: GAME_NAME,
  minSeats: 2,
  maxSeats: 4,
  setup({ seats, rng }) {
    const deck = deal(rng);
    // One wreck more than there are crews, so there is always a quieter one.
    const wrecks = deck.splice(0, seats.length + 1);
    return {
      seats: [...seats],
      round: 0,
      hands: Object.fromEntries(seats.map((x) => [x, Array.from({ length: ROUNDS }, (_, i) => `${x}-${i + 1}`)])),
      chosen: Object.fromEntries(seats.map((x) => [x, null])),
      wrecks,
      deck,
      coins: Object.fromEntries(seats.map((x) => [x, 0])),
      last: [],
    };
  },
  // Everyone who has not chosen yet may, in any order.
  activeSeats: (s) => (s.round >= ROUNDS ? [] : s.seats.filter((x) => !s.chosen[x])),
  getLegalMoves: (s, seat) => (game.activeSeats(s).includes(seat) ? s.hands[seat].flatMap((card) => s.wrecks.map((_, wreck) => ({ card, wreck }))) : []),
  applyMove(s, seat, move): MoveResult<State> {
    if (!game.activeSeats(s).includes(seat)) return { ok: false, error: 'You have already chosen this round.' };
    if (!s.hands[seat].includes(move.card) || !s.wrecks[move.wreck]) return { ok: false, error: 'Send a card from your hand to one of the wrecks.' };
    const next: State = { ...s, chosen: { ...s.chosen, [seat]: { card: move.card, wreck: move.wreck } } };
    if (s.seats.some((x) => !next.chosen[x])) return { ok: true, state: next, events: [{ type: 'ready', seat }] };
    const { state, events } = resolve(next);
    return { ok: true, state, events: [{ type: 'ready', seat }, ...events], reveal: true };
  },
  projectView: (s, seat): View => ({
    seats: s.seats,
    round: s.round,
    wrecks: s.wrecks,
    coins: s.coins,
    last: s.last,
    hand: seat ? (s.hands[seat] ?? []) : [],
    mine: seat ? (s.chosen[seat] ?? null) : null,
    // That a crew has chosen is public. What it chose is not.
    ready: s.seats.filter((x) => s.chosen[x]),
    handSizes: Object.fromEntries(s.seats.map((x) => [x, s.hands[x].length])),
  }),
  // The bot likes rich wrecks and spends high cards on them, but not every time: a bot you can read is no fun to bluff.
  computeBotMove(s, seat, rng) {
    const ranked = s.wrecks.map((w, wreck) => ({ wreck, worth: w.coins + rng.next() * 4 })).sort((a, b) => b.worth - a.worth);
    const { wreck } = ranked[0];
    const hand = [...s.hands[seat]].sort((a, b) => strength(a) - strength(b));
    const rank = s.wrecks.filter((w) => w.coins < s.wrecks[wreck].coins).length / Math.max(1, s.wrecks.length - 1);
    const at = Math.round(rank * (hand.length - 1) + (rng.next() - 0.5) * 2.4);
    return { card: hand[Math.max(0, Math.min(hand.length - 1, at))], wreck };
  },
  handleAbandon: (s) => s,
  outcome(s) {
    if (s.round < ROUNDS) return null;
    const best = Math.max(...Object.values(s.coins));
    return { winners: s.seats.filter((x) => s.coins[x] === best), scores: s.coins };
  },
  // What the leak fuzzer must never find in a frame: other crews' cards, chosen or not, and the treasure to come.
  secretsFor: (s, viewer) => [...s.seats.filter((x) => x !== viewer).flatMap((x) => s.hands[x]), ...s.deck.map((w) => w.haul)],
};

export default game;
