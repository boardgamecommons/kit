// Terraces: place a garden tile, score the bed it joins, draw a hidden tile. Rules in ../RULES.md.
import type { BotDifficulty, Game, GameEvent, MoveResult, Rng, SeatId } from '@boardgamecommons/core';
import { counters, deck, hand, squareGrid } from '@boardgamecommons/tabletop';
import type { Counters, Deck, Hand, SquareGrid } from '@boardgamecommons/tabletop';
import { choosePlacement } from './bot.ts';

export const KINDS = ['herb', 'bloom', 'vine', 'pond'] as const;
/** Squares along a side for each length, and how many tiles of each kind fill it with a few to spare. */
const LENGTHS = { short: 5, standard: 6, long: 7 };
const PER_KIND: Record<number, number> = { 5: 7, 6: 10, 7: 14 };
/** t-0 is a herb, t-1 a bloom, and so on round the kinds. */
const tiles = (size: number) => Array.from({ length: KINDS.length * PER_KIND[size] }, (_, i) => `t-${i}`);
export const kindOf = (tile: string): string => KINDS[Number(tile.slice(2)) % KINDS.length];

export type State = {
  seats: SeatId[];
  /** Each cell holds a tile kind, or null when empty. */
  board: SquareGrid;
  bag: Deck;
  hands: { [seat: string]: Hand };
  scores: Counters;
  turn: number;
  phase: 'place' | 'draw';
};

export type Move = { kind: 'place'; tile: string; x: number; y: number } | { kind: 'draw' };

const full = (s: State) => s.board.cells.every((c) => c !== null);
const over = (s: State) => full(s) || s.seats.every((seat) => s.hands[seat].length === 0);
const empty = (s: State) => s.board.cells.every((c) => c === null);
const current = (s: State) => s.seats[s.turn];

/** The size of the same-kind bed that (x, y) belongs to. */
function bedSize(board: SquareGrid, x: number, y: number): number {
  const bed = squareGrid.groups(board).find((g) => g.cells.some(([cx, cy]) => cx === x && cy === y));
  return bed ? bed.cells.length : 0;
}

function placeError(s: State, seat: SeatId, tile: unknown, x: unknown, y: unknown): string | null {
  if (typeof tile !== 'string' || !hand.has(s.hands[seat], tile)) return 'That tile is not in your hand.';
  if (typeof x !== 'number' || typeof y !== 'number' || !squareGrid.inBounds(s.board, x, y)) return 'That square is not on the board.';
  if (squareGrid.get(s.board, x, y) !== null) return 'That square is taken.';
  if (!empty(s) && !squareGrid.neighbours(s.board, x, y).some(([nx, ny]) => squareGrid.get(s.board, nx, ny) !== null))
    return 'Place your tile next to one already on the board.';
  return null;
}

/** Passes the turn to the next seat that still holds a tile. */
function endTurn(s: State): State {
  let turn = s.turn;
  for (let i = 0; i < s.seats.length; i++) {
    turn = (turn + 1) % s.seats.length;
    if (s.hands[s.seats[turn]].length) break;
  }
  return { ...s, turn, phase: 'place' };
}

const terraces: Game<State, Move, any> = {
  id: 'terraces',
  name: 'Terraces',
  minSeats: 2,
  maxSeats: 4,
  options: [
    {
      id: 'length',
      label: 'Length',
      kind: 'choice',
      choices: [{ value: 'short', label: 'Short, 5×5' }, { value: 'standard', label: 'Standard, 6×6' }, { value: 'long', label: 'Long, 7×7' }],
      default: 'standard',
    },
  ],

  setup({ seats, rng, options }) {
    const size = LENGTHS[(options?.length as keyof typeof LENGTHS | undefined) ?? 'standard'];
    let bag = deck.shuffle(deck.create(tiles(size)), rng);
    const hands: State['hands'] = {};
    for (const seat of seats) {
      const { deck: rest, drawn } = deck.draw(bag, 2);
      bag = rest;
      hands[seat] = hand.add([], ...drawn);
    }
    return { seats: [...seats], board: squareGrid.create(size, size), bag, hands, scores: counters.create(seats), turn: 0, phase: 'place' };
  },

  activeSeats: (s) => (over(s) ? [] : [current(s)]),

  getLegalMoves(s, seat) {
    if (over(s) || seat !== current(s)) return [];
    if (s.phase === 'draw') return [{ kind: 'draw' }];
    const moves: Move[] = [];
    for (const tile of s.hands[seat])
      for (let y = 0; y < s.board.h; y++) for (let x = 0; x < s.board.w; x++) if (!placeError(s, seat, tile, x, y)) moves.push({ kind: 'place', tile, x, y });
    return moves;
  },

  applyMove(s, seat, move): MoveResult<State> {
    if (over(s)) return { ok: false, error: 'The game is over, so no more tiles can be placed.' };
    if (seat !== current(s)) return { ok: false, error: 'It is not your turn yet.' };
    const m = (move && typeof move === 'object' ? move : {}) as Record<string, unknown>;
    if (m.kind !== 'place' && m.kind !== 'draw') return { ok: false, error: 'Choose a move: place one of your tiles, or draw a tile.' };
    if (s.phase === 'draw' && m.kind === 'place') return { ok: false, error: 'Draw a tile to end your turn.' };
    if (s.phase === 'place' && m.kind === 'draw') return { ok: false, error: 'Place one of your tiles before you draw.' };

    if (m.kind === 'draw') {
      const { deck: bag, drawn } = deck.draw(s.bag, 1);
      const events: GameEvent[] = [{ type: 'terraces.draw', seat, drew: drawn.length }];
      if (drawn.length) events.push({ type: 'terraces.drew', seat, tile: drawn[0], tileKind: kindOf(drawn[0]), visibleTo: [seat] });
      const next = endTurn({ ...s, bag, hands: { ...s.hands, [seat]: hand.add(s.hands[seat], ...drawn) } });
      return { ok: true, state: next, events, reveal: drawn.length > 0 };
    }

    const error = placeError(s, seat, m.tile, m.x, m.y);
    if (error) return { ok: false, error };
    const tile = m.tile as string;
    const [x, y] = [m.x as number, m.y as number];
    const board = squareGrid.set(s.board, x, y, kindOf(tile));
    const points = bedSize(board, x, y);
    const next: State = { ...s, board, hands: { ...s.hands, [seat]: hand.remove(s.hands[seat], tile) }, scores: counters.add(s.scores, seat, points), phase: 'draw' };
    return { ok: true, state: next, events: [{ type: 'terraces.place', seat, tile, tileKind: kindOf(tile), x, y, points }] };
  },

  projectView(s, seat) {
    return {
      board: s.board,
      scores: s.scores,
      turn: over(s) ? null : current(s),
      phase: s.phase,
      bag: deck.size(s.bag),
      handSizes: Object.fromEntries(s.seats.map((x) => [x, s.hands[x].length])),
      hand: seat !== null && s.hands[seat] ? s.hands[seat].map((tile) => ({ tile, kind: kindOf(tile) })) : [],
    };
  },

  computeBotMove(s, seat, rng: Rng, difficulty: BotDifficulty = 'normal') {
    const moves = terraces.getLegalMoves(s, seat);
    const placements = moves.filter((m) => m.kind === 'place');
    if (!placements.length) return moves[0];
    // The bot gets its own seat's view, never the state, so it cannot see another hand or the bag.
    const v = terraces.projectView(s, seat);
    const after = s.seats.map((_, i) => s.seats[(s.seats.indexOf(seat) + 1 + i) % s.seats.length]);
    return choosePlacement({
      width: s.board.w,
      cells: v.board.cells.map((c: string | null) => KINDS.indexOf(c as (typeof KINDS)[number])),
      hand: v.hand.map((h: { tile: string; kind: string }) => ({ tile: h.tile, kind: KINDS.indexOf(h.kind as (typeof KINDS)[number]) })),
      rivals: after.filter((x) => x !== seat).map((x) => v.handSizes[x]),
      bag: v.bag,
      perKind: KINDS.map(() => PER_KIND[s.board.w]),
      edgeFirst: s.seats.indexOf(seat) % 2 === 1,
    }, placements, rng, difficulty);
  },

  // The kernel's bot plays an abandoned seat, so the rules need no change.
  handleAbandon: (s) => s,

  outcome(s) {
    if (!over(s)) return null;
    const top = Math.max(...s.seats.map((x) => counters.get(s.scores, x)));
    return { winners: s.seats.filter((x) => counters.get(s.scores, x) === top), scores: { ...s.scores } };
  },

  secretsFor(s, viewer) {
    const others = s.seats.filter((x) => x !== viewer).flatMap((x) => s.hands[x]);
    return [...others, ...s.bag.cards];
  },
};

export default terraces;
