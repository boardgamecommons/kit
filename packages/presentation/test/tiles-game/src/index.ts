// The smallest whole game with a hidden rack and a wall: draw a tile, put one down, until the wall is short. Each tile put down adds five to
// the pot and a domino to the line. Whoever keeps the most dots wins.
import type { Game, SeatId } from '@boardgamecommons/core';

/** One of 136 tiles: its face, then which copy it is, such as `d5.2`. A string, because the Kit's leak check looks for strings. */
export type Tile = string;
export type State = { seats: SeatId[]; racks: Tile[][]; wall: Tile[]; down: Tile[]; turn: number };
export type View = { seats: SeatId[]; racks: (Tile[] | number)[]; wall: number; down: Tile[]; turn: number };
export type Move = { put: Tile };

const LAST = 28;
const KINDS = [...['c', 'd', 'b'].flatMap((suit) => Array.from({ length: 9 }, (_, i) => `${suit}${i + 1}`)), 'east', 'south', 'west', 'north', 'red', 'green', 'white'];
const TILES: Tile[] = KINDS.flatMap((kind) => [0, 1, 2, 3].map((copy) => `${kind}.${copy}`));
const inOrder = (rack: Tile[]) => rack.sort((a, b) => TILES.indexOf(a) - TILES.indexOf(b));
const dots = (rack: Tile[]) => rack.filter((t) => t[0] === 'd').length;

const game: Game<State, Move, View> = {
  id: 'tiles-game',
  name: 'Tiles fixture',
  minSeats: 2,
  maxSeats: 2,
  setup({ seats, rng }) {
    const all = rng.shuffle(TILES);
    const racks = seats.map((_, i) => inOrder(all.slice(i * 13, i * 13 + 13)));
    const wall = all.slice(seats.length * 13);
    racks[0].push(wall.pop()!);
    return { seats: [...seats], racks, wall, down: [], turn: 0 };
  },
  activeSeats: (s) => (s.down.length >= LAST ? [] : [s.seats[s.turn % 2]]),
  getLegalMoves: (s, seat) => (game.activeSeats(s).includes(seat) ? s.racks[s.seats.indexOf(seat)].map((put) => ({ put })) : []),
  applyMove(s, seat, move) {
    const me = s.seats.indexOf(seat);
    if (!game.activeSeats(s).includes(seat) || !s.racks[me].includes(move?.put)) return { ok: false, error: 'That tile is not in your rack.' };
    const wall = [...s.wall];
    const racks = s.racks.map((r, i) => (i === me ? inOrder(r.filter((t) => t !== move.put)) : [...r, wall.pop()!]));
    // The next player sees the tile drawn for them, so nobody can take the move back and draw again.
    return { ok: true, reveal: true, state: { ...s, racks, wall, down: [...s.down, move.put], turn: s.turn + 1 }, events: [{ type: 'put', seat, tile: move.put }] };
  },
  projectView: (s, seat) => ({ ...s, racks: s.racks.map((r, i) => (s.seats[i] === seat ? r : r.length)), wall: s.wall.length }),
  secretsFor: (s, viewer) => [...s.wall, ...s.racks.flatMap((r, i) => (s.seats[i] === viewer ? [] : r))],
  computeBotMove: (s, seat) => ({ put: s.racks[s.seats.indexOf(seat)][0] }),
  handleAbandon: (s) => s,
  outcome(s) {
    if (s.down.length < LAST) return null;
    const scores = Object.fromEntries(s.seats.map((seat, i) => [seat, dots(s.racks[i])]));
    const most = Math.max(...Object.values(scores));
    return { winners: s.seats.filter((seat) => scores[seat] === most), scores };
  },
};
export default game;
