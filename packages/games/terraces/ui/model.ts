// Terraces' semantic presentation model: the garden, your tiles and the bed each placement would join.
// Both renderers (through art.ts) and the accessibility mirror read it. Which tile you are
// about to place is a local choice (`local`), not a move, until you tap a square.
import { SEAT_SHAPES, type Frame, type ToGame } from '@boardgamecommons/core';
import { formatSeat, indexOf, type FigureSpot, type Item, type Label, type Scene } from '@boardgamecommons/presentation';

export type TileKind = 'herb' | 'bloom' | 'vine' | 'pond';
export const KIND_LABEL: Record<TileKind, string> = { herb: 'Herb', bloom: 'Bloom', vine: 'Vine', pond: 'Pond' };

interface View {
  board: { w: number; h: number; cells: (TileKind | null)[] };
  scores: Record<string, number>;
  turn: string | null;
  phase: 'place' | 'draw';
  bag: number;
  handSizes: Record<string, number>;
  hand: { tile: string; kind: TileKind }[];
}

export type Thing =
  /** A square of the garden. `offer` is the tile that would go here, with its points and the sides it would join. */
  | (Item & { kind: 'cell'; taken: boolean; legal: boolean; offer: TileKind | null; points: number; joins: number })
  /** A tile, in your rack or in the garden. `joins` has a bit per side that meets its own kind (1 up, 2 right, 4 down, 8 left). */
  | (Item & { kind: 'tile'; tile: TileKind; joins: number; laid: boolean; bed: string[]; back?: boolean })
  | (Item & { kind: 'bag'; count: number })
  /** Where a tile from the bag may be let go. */
  | (Item & { kind: 'zone' })
  | (Item & { kind: 'seat'; tiles: number; active: boolean; back: number; aside: number });
export type GardenScene = Scene<Thing> & {
  garden: { x: number; y: number; size: number; across: number; rail: number };
  rack: { x: number; y: number; w: number; h: number; lip: number };
};

const SIDES = [[0, -1, 1], [1, 0, 2], [0, 1, 4], [-1, 0, 8]] as const;
const at = (b: View['board'], x: number, y: number) => (x < 0 || y < 0 || x >= b.w || y >= b.h ? null : b.cells[y * b.w + x]);
const CORNERS = [[-1, -1, 16], [1, -1, 32], [1, 1, 64], [-1, 1, 128]] as const;
const joinsOf = (b: View['board'], x: number, y: number, kind: TileKind) => [...SIDES, ...CORNERS].reduce<number>((m, [dx, dy, bit]) => (at(b, x + dx, y + dy) === kind ? m | bit : m), 0);

/** The squares of the same-kind bed that `kind` at (x, y) joins, itself included. A placement scores one point for each. */
function bed(board: View['board'], x: number, y: number, kind: TileKind): string[] {
  const seen = new Set([`cell:${x},${y}`]);
  const todo: [number, number][] = [[x, y]];
  while (todo.length) {
    const [cx, cy] = todo.pop()!;
    for (const [dx, dy] of SIDES) {
      const key = `cell:${cx + dx},${cy + dy}`;
      if (seen.has(key) || at(board, cx + dx, cy + dy) !== kind) continue;
      seen.add(key);
      todo.push([cx + dx, cy + dy]);
    }
  }
  return [...seen];
}

/** Which tile lies on which square, and who put it there, from the public log: it lets a tile travel from its rack. */
function laidTiles(f: Frame): Map<string, { tile: string; seat: string }> {
  const out = new Map<string, { tile: string; seat: string }>();
  for (const e of f.log)
    for (const ev of e.events) if (ev.type === 'terraces.place') out.set(`${ev.x},${ev.y}`, { tile: String(ev.tile), seat: String(ev.seat) });
  return out;
}

function status(f: Frame, v: View, chosen: TileKind | null): string {
  if (f.outcome) return `Game over: ${f.outcome.winners.map((w) => formatSeat(f, w)).join(' and ')} won.`;
  if (f.seat !== null && f.activeSeats.includes(f.seat)) {
    if (v.phase === 'draw') return v.bag > 0 ? 'Your turn: draw from the bag.' : 'Your turn: the bag is empty, so end your turn.';
    return chosen ? `Your turn: place your ${KIND_LABEL[chosen]} on a lit square.` : 'Your turn: choose a tile to place.';
  }
  return v.turn ? `Waiting for ${formatSeat(f, v.turn)}…` : 'Watching.';
}

export function model({ frame: f, pending }: ToGame, narrow: boolean, local: string | null): GardenScene {
  const v = f.view as unknown as View;
  const p = pending as { kind?: string; tile?: string; x?: number; y?: number } | null;
  const held = (t: string | null | undefined) => (t && v.hand.some((h) => h.tile === t) ? t : null);
  // The tile you tapped, else the one a pending placement uses, else your first.
  // While you draw, the bag is the only thing to do, so no tile stands out.
  const placingNow = v.phase === 'place';
  const tile = placingNow ? (held(local) ?? held(p?.kind === 'place' ? p.tile : null) ?? v.hand[0]?.tile ?? null) : null;
  const chosen = v.hand.find((h) => h.tile === tile)?.kind ?? null;

  const wide = !narrow;
  const [W, H] = wide ? [1200, 700] : [420, 690];
  // The garden fills the same space at every size.
  const across = v.board.w;
  const size = (wide ? 600 : 384) / across;
  const garden = wide ? { x: 300, y: 50, size, across, rail: 26 } : { x: 18, y: 100, size, across, rail: 14 };
  const rack = wide ? { x: 948, y: 136, w: 234, h: 136, lip: 14 } : { x: 14, y: 516, w: 206, h: 118, lip: 12 };
  const spot = { size: wide ? 100 : 88, x: rack.x + (wide ? 15 : 13), y: rack.y + (wide ? 18 : 15) };
  const items: Thing[] = [];
  const labels: Label[] = [];

  // Seats: down the left side of a wide table, across the top of a phone.
  const n = f.seats.length;
  const figures: FigureSpot[] = [];
  const plate = wide ? { w: 226, h: 118 } : { w: (W - 16 - (n - 1) * 8) / n, h: 66 };
  f.seats.forEach((seat, i) => {
    const [x, y] = wide ? [18, 350 - (n * (plate.h + 18) - 18) / 2 + i * (plate.h + 18)] : [8 + i * (plate.w + 8), 8];
    const name = formatSeat(f, seat);
    const score = v.scores[seat] ?? 0;
    const tiles = v.handSizes[seat] ?? 0;
    const active = !f.outcome && f.activeSeats.includes(seat);
    // Each player stands at the right of their plate, with the tiles they hold beside them. A phone's plate for three or four is too narrow
    // for that, so its tiles are left to the seat's label and its name goes under the player.
    const slim = !wide && n > 2;
    const stand = wide ? 92 : slim ? 46 : 54;
    items.push({ id: `seat:${seat}`, kind: 'seat', x, y, ...plate, label: `${name}: ${score} points, ${tiles} tiles`, tiles: slim ? 0 : tiles, active, back: wide ? 22 : 20, aside: stand * 0.86 });
    figures.push({ seat, x: x + plate.w - stand / 2 - (wide ? 4 : 0), y: y + (slim ? 40 : plate.h - (wide ? 8 : 5)), size: stand });
    const ink = '#2a1c10';
    labels.push(
      { id: `name:${seat}`, x: x + (wide ? 16 : 10), y: y + (wide ? 28 : slim ? 54 : 18), text: `${SEAT_SHAPES[i % SEAT_SHAPES.length]} ${name}`, size: wide ? 19 : 13, align: 'start', look: 'strong', fit: plate.w - (wide ? 18 : 14) - (slim ? 0 : stand * 0.86), colour: ink },
      { id: `score:${seat}`, x: x + (wide ? 16 : 10), y: y + (wide ? 78 : slim ? 25 : 46), text: String(score), size: wide ? 46 : 26, align: 'start', look: 'strong', colour: ink },
    );
  });

  const laid = laidTiles(f);
  for (let y = 0; y < v.board.h; y++)
    for (let x = 0; x < v.board.w; x++) {
      const here = v.board.cells[y * v.board.w + x];
      const move = { kind: 'place', tile: tile ?? '', x, y };
      const moveIndex = tile ? indexOf(f.legalMoves, move) : undefined;
      const selected = p?.kind === 'place' && p.x === x && p.y === y;
      const offer = !here && chosen && (moveIndex !== undefined || selected) ? chosen : null;
      const joined = offer ? bed(v.board, x, y, offer) : [];
      const points = joined.length;
      const where = `Row ${y + 1}, Column ${x + 1}`;
      items.push({
        id: `cell:${x},${y}`,
        kind: 'cell',
        x: garden.x + x * size,
        y: garden.y + y * size,
        w: size,
        h: size,
        label: here ? `${where}, ${KIND_LABEL[here]}` : selected && chosen ? `${where}, selected for ${KIND_LABEL[chosen]}, scores ${points}` : offer ? `${where}, empty, place ${KIND_LABEL[offer]} for ${points} point${points === 1 ? '' : 's'}` : `${where}, empty`,
        move,
        about: here ? 'Laid tiles stay where they are.' : points ? `It would make a bed of ${points}, for ${points} point${points === 1 ? '' : 's'}.` : 'An empty square beside a laid tile can take one.',
        moveIndex,
        selected,
        taken: here !== null || selected,
        legal: moveIndex !== undefined,
        offer,
        points,
        joins: offer ? joinsOf(v.board, x, y, offer) : 0,
        dropTarget: moveIndex !== undefined,
        // The whole bed it would make, lit as one, and what that scores.
        preview: offer ? { light: joined, value: `+${points}` } : undefined,
        data: { cell: `${x},${y}` },
      });
      // Only a placement that beats the usual single point is worth words on the board.
      if (offer && points > 1 && !selected) labels.push({ id: `points:${x},${y}`, x: garden.x + (x + 0.5) * size, y: garden.y + (y + 0.5) * size, text: `+${points}`, size: size * 0.3, look: 'badge' });
    }

  // Tiles in the garden. Their squares carry the words, so these say nothing to a screen reader.
  for (let y = 0; y < v.board.h; y++)
    for (let x = 0; x < v.board.w; x++) {
      const here = v.board.cells[y * v.board.w + x];
      if (!here) continue;
      const by = laid.get(`${x},${y}`);
      items.push({
        id: `laid:${x},${y}`,
        piece: by ? `tile:${by.tile}` : undefined,
        from: by ? `seat:${by.seat}` : undefined,
        kind: 'tile',
        x: garden.x + x * size,
        y: garden.y + y * size,
        w: size,
        h: size,
        label: '',
        tile: here,
        joins: joinsOf(v.board, x, y, here),
        laid: true,
        bed: bed(v.board, x, y, here),
        data: { at: `${x},${y}` },
      });
    }

  // Your rack. The tile you are placing waits on its square until you confirm.
  v.hand.forEach((h, i) => {
    const waiting = p?.kind === 'place' && p.tile === h.tile && p.x !== undefined && p.y !== undefined;
    items.push({
      id: `tile:${h.tile}`,
      kind: 'tile',
      ...(waiting ? { x: garden.x + p.x! * size, y: garden.y + p.y! * size, w: size, h: size } : { x: spot.x + i * (spot.size + 4), y: spot.y, w: spot.size, h: spot.size, select: h.tile }),
      from: 'bag',
      label: waiting ? '' : `${KIND_LABEL[h.kind]} tile${h.tile === tile ? ', chosen' : ''}`,
      selected: h.tile === tile,
      raise: waiting ? 6 : 12,
      draggable: !waiting && v.phase === 'place' && f.seat !== null && f.activeSeats.includes(f.seat),
      side: 'face',
      tile: h.kind,
      joins: 0,
      laid: false,
      bed: [],
      data: { tile: h.tile },
    });
  });

  const drawMove = { kind: 'draw' } as const;
  const sack = wide ? { x: 990, y: 350, w: 150, h: 176 } : { x: 272, y: 508, w: 108, h: 126 };
  // The tile you are about to draw, face down and out of sight behind the bag until a hand takes it.
  const drawIndex = indexOf(f.legalMoves, drawMove);
  if (v.bag > 0 && f.seat !== null) {
    const free = { x: spot.x + v.hand.length * (spot.size + 4), y: spot.y, w: spot.size, h: spot.size };
    if (drawIndex !== undefined) items.push({ id: 'rack', kind: 'zone', unseen: true, x: rack.x - rack.w * 0.15, y: rack.y - rack.h * 0.25, w: rack.w * 1.3, h: rack.h * 1.5, label: '', dropTarget: true, rest: free });
    items.push({ id: 'next', kind: 'tile', x: sack.x + (sack.w - spot.size) / 2, y: sack.y + (sack.h - spot.size) / 2, w: spot.size, h: spot.size, label: '', side: 'back', back: true, unseen: true, tile: 'herb', joins: 0, laid: false, bed: [], onto: ['rack'], draggable: drawIndex !== undefined });
  }
  items.push({
    id: 'bag',
    kind: 'bag',
    ...sack,
    label: v.bag > 0 ? `Bag, ${v.bag} tiles. Draw one` : 'Bag, empty. End your turn',
    move: f.seat === null ? undefined : drawMove,
    about: v.bag > 0 ? 'Drawing refills your rack and ends your turn.' : 'With the bag empty, this only ends your turn.',
    moveIndex: drawIndex,
    brings: drawIndex !== undefined && v.bag > 0 ? 'next' : undefined,
    selected: p?.kind === 'draw',
    count: v.bag,
    data: { action: 'draw' },
  });
  labels.push({ id: 'bag', x: sack.x + sack.w / 2, y: sack.y + sack.h + (wide ? 28 : 16), text: String(v.bag), size: wide ? 24 : 16, look: 'strong' });

  const placing = p?.kind === 'place' && chosen && p.x !== undefined && p.y !== undefined ? bed(v.board, p.x, p.y, chosen).length : 0;
  return {
    width: W,
    height: H,
    status: status(f, v, chosen),
    confirmLabel: placing ? `Place ${KIND_LABEL[chosen!]} +${placing}` : p?.kind === 'draw' ? (v.bag > 0 ? 'Draw tile' : 'End turn') : undefined,
    items,
    labels,
    figures,
    garden,
    rack,
  };
}

/** Each kind pairs a colour with a motif, so no kind depends on colour alone. */
export const KIND_COLOUR: Record<TileKind, string> = { herb: '#3f7d46', bloom: '#b8406b', vine: '#5b4596', pond: '#1f7c96' };
