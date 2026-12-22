// Crosslight's semantic presentation model: the one place that decides what the table shows and where. art.ts paints it, on the GPU and on the
// Compatibility renderer alike, and the accessibility mirror reads it.
//
// A move is three choices: a lamp, a square, a facing. `choose` keeps track of them, so a tap, a drag and the keyboard all work the same way, and
// `preview` lights what each choice would do before it is made.
import { SEAT_SHAPES, type Frame, type ToGame } from '@boardgamecommons/core';
import { choose, formatSeat, type Item, type Label, type Scene } from '@boardgamecommons/presentation';
import { AHEAD, beamOf, FACES, litBy, nameOf, OIL, PILLARS, play, SIZE, type Move, type State } from '../src/index.ts';

export type Thing =
  | (Item & { kind: 'square'; open: boolean })
  /** `side` 0 plays round lamps, 1 square ones. */
  | (Item & { kind: 'lamp'; owner: number; gone: boolean })
  /** The rival beams a lamp is caught in, as two pips: one lit is a warning, two put it out. */
  | (Item & { kind: 'pips'; owner: number; lit: number })
  | (Item & { kind: 'beam'; owner: number; face: number })
  | (Item & { kind: 'turn'; face: number })
  | (Item & { kind: 'seat'; owner: number; lamps: number; active: boolean })
  | (Item & { kind: 'oil'; left: number });
export type HarbourScene = Scene<Thing> & {
  board: { x: number; y: number; size: number };
  /** Lamps the last move put out, for a flash. */
  out: { at: string; owner: number }[];
  moves: number;
};

const ARROWS = ['↑', '→', '↓', '←'];

export function model(msg: ToGame, narrow: boolean, local: string | null): HarbourScene {
  const f = msg.frame;
  const s = f.view as unknown as State;
  const mine = f.seat !== null && f.activeSeats.includes(f.seat);
  const c = choose<Move>(msg, local, ['lamp', 'to', 'face']);
  const { lamp, to, face } = c.picked;

  const [W, H] = narrow ? [420, 690] : [1200, 700];
  const size = narrow ? 54 : 90;
  const board = narrow ? { x: 21, y: 118, size } : { x: 285, y: 35, size };
  const middle = (at: string) => at.split(',').map((n, i) => (i ? board.y : board.x) + (Number(n) + 0.5) * size);
  const items: Thing[] = [];
  const labels: Label[] = [];

  // Your rival above, you below.
  const plate = narrow ? { w: 180, h: 74 } : { w: 214, h: 104 };
  f.seats.forEach((seat, owner) => {
    const below = f.seat === null ? owner === 0 : seat === f.seat;
    const [x, y] = narrow ? [21, below ? 526 : 22] : [34, below ? 540 : 56];
    const lamps = s.lamps.filter((l) => l.seat === seat).length;
    items.push({ id: `seat:${seat}`, kind: 'seat', x, y, ...plate, owner, lamps, active: f.activeSeats.includes(seat), label: `${formatSeat(f, seat)}: ${lamps} lamps` });
    labels.push({ id: `name:${seat}`, x: x + 16, y: y + plate.h * 0.3, text: `${SEAT_SHAPES[owner]} ${formatSeat(f, seat)}`, size: narrow ? 16 : 20, align: 'start', look: 'strong' });
  });
  const oil = narrow ? { x: 259, y: 526, w: 140, h: 74 } : { x: 972, y: 238, w: 190, h: 224 };
  items.push({ id: 'oil', kind: 'oil', ...oil, left: OIL - s.moves, label: `${OIL - s.moves} moves of oil left` });
  labels.push({ id: 'oil', x: oil.x + oil.w * (narrow ? 0.72 : 0.5), y: oil.y + oil.h * (narrow ? 0.5 : 0.88), text: String(OIL - s.moves), size: narrow ? 26 : 30, look: 'strong' });

  // The board as it would be with the move that is waiting.
  const chosen = s.lamps.find((l) => l.id === lamp);
  const next = c.whole ? play(s.lamps, { lamp: lamp!, to: to!, face: face! }) : null;
  const shown = next ? [...next.lamps, ...next.out] : s.lamps;
  const lit = litBy(shown);

  /** What a move would do, in light: where the beam falls and which lamps go out. */
  const seen = (m: Move) => {
    const after = play(s.lamps, m);
    const all = [...after.lamps, ...after.out];
    const beam = beamOf(all, all.find((l) => l.id === m.lamp)!);
    const won = after.out.filter((l) => l.seat !== f.seat).length;
    const lost = after.out.length - won;
    return {
      preview: { light: beam.squares.map((q) => `sq:${q}`), value: won || lost ? [won ? `+${won}` : '', lost ? `−${lost}` : ''].join(' ').trim() : undefined },
      says: `${won ? `, puts out ${won}` : ''}${lost ? `, loses ${lost}` : ''}`,
    };
  };
  /** The facing to try first on a new square: the best catch, else the way it faces now. */
  const settle = (left: Move[]) => {
    const gain = (m: Move) => play(s.lamps, m).out.reduce((n, l) => n + (l.seat === f.seat ? -1 : 1), 0) + (m.face === chosen?.face ? 0.5 : 0);
    return left.reduce((a, b) => (gain(b) > gain(a) ? b : a));
  };

  for (let y = 0; y < SIZE; y++)
    for (let x = 0; x < SIZE; x++) {
      const at = `${x},${y}`;
      const cell = { kind: 'square' as const, x: board.x + x * size, y: board.y + y * size, w: size, h: size };
      if (PILLARS.includes(at)) {
        items.push({ id: `pillar:${at}`, ...cell, label: `${nameOf(at)}, pillar`, open: false });
        continue;
      }
      // The square under the lamp is the lamp's own to offer, below.
      const offer = mine && chosen && !to && at !== `${chosen.x},${chosen.y}` ? c.tap('to', at, settle) : {};
      const what = offer.move ? seen(offer.move as unknown as Move) : null;
      items.push({
        id: `sq:${at}`,
        ...cell,
        // Only somewhere to go is worth saying: lamps and pillars name their own squares.
        label: what ? `${nameOf(at)}, move here${what.says}` : '',
        short: nameOf(at),
        ...offer,
        dropTarget: Boolean(what),
        preview: what?.preview,
        open: Boolean(what),
        data: { cell: at },
      });
    }

  for (const l of shown) {
    const beam = beamOf(shown, l);
    const last = beam.squares.at(-1);
    if (!last) continue;
    const owner = s.seats.indexOf(l.seat);
    const [[ax, ay], [bx, by]] = [middle(`${l.x},${l.y}`), middle(last)];
    // Up to the rim of the lamp it lands on, or to the wall.
    const [dx, dy] = AHEAD[l.face];
    const stop = beam.hits ? -size * 0.3 : size * 0.5;
    const [ex, ey] = [bx + dx * stop, by + dy * stop];
    const wide = size * 0.6;
    items.push({
      id: `beam:${l.id}:${l.x},${l.y}:${l.face}:${beam.squares.length}`,
      kind: 'beam',
      x: Math.min(ax, ex) - (dx ? 0 : wide / 2),
      y: Math.min(ay, ey) - (dy ? 0 : wide / 2),
      w: dx ? Math.abs(ex - ax) : wide,
      h: dy ? Math.abs(ey - ay) : wide,
      label: '',
      owner,
      face: l.face,
    });
  }

  for (const l of shown) {
    const own = l.seat === f.seat;
    const at = `${l.x},${l.y}`;
    const gone = next?.out.includes(l);
    const picked = l.id === lamp;
    // A second tap on the chosen lamp keeps it where it stands, to turn it there.
    const tap = !mine || !own ? {} : picked && !to ? c.tap('to', at, settle) : c.tap('lamp', l.id);
    items.push({
      id: `lamp:${l.id}`,
      kind: 'lamp',
      x: board.x + l.x * size,
      y: board.y + l.y * size,
      w: size,
      h: size,
      ...tap,
      selected: picked,
      tilt: l.face * 90,
      to: `seat:${l.seat}`,
      raise: 8,
      draggable: mine && own && !to,
      label: `${own ? 'Your' : `${formatSeat(f, l.seat)}'s`} lamp on ${nameOf(at)}, facing ${FACES[l.face]}${gone ? ', going out' : lit[l.id] ? ', caught in one beam' : ''}${picked ? ', chosen' : ''}`,
      owner: s.seats.indexOf(l.seat),
      gone: Boolean(gone),
      data: { lamp: l.id },
    });
    // In the corner of its square, clear of the shutter whichever way it faces.
    if (lit[l.id]) items.push({ id: `pips:${l.id}`, kind: 'pips', x: board.x + (l.x + (narrow ? 0.36 : 0.52)) * size, y: board.y + (l.y + (narrow ? -0.06 : 0.02)) * size, w: size * (narrow ? 0.68 : 0.46), h: size * (narrow ? 0.36 : 0.26), label: '', owner: 1 - s.seats.indexOf(l.seat), lit: Math.min(2, lit[l.id]) });
  }

  // Last, the way it faces: a tap on the square next to it turns it.
  if (mine && to)
    AHEAD.forEach(([dx, dy], way) => {
      const tap = c.tap('face', way);
      if (!tap.move) return;
      const what = seen(tap.move as unknown as Move);
      const [x, y] = to.split(',').map(Number);
      items.push({ id: `turn:${way}`, kind: 'turn', x: board.x + (x + dx) * size, y: board.y + (y + dy) * size, w: size, h: size, ...tap, raise: 0, face: way, preview: what.preview, label: `Face ${FACES[way]}${what.says}`, data: { face: String(way) } });
    });

  const turn = f.activeSeats[0];
  const last = f.log.at(-1)?.events ?? [];
  return {
    width: W,
    height: H,
    status: f.outcome
      ? `Game over: ${f.outcome.winners.length > 1 ? 'a draw' : `${formatSeat(f, f.outcome.winners[0])} ${f.outcome.winners[0] === f.seat ? 'win' : 'wins'}`}.`
      : mine ? `Your turn: ${!lamp ? 'choose a lamp' : !to ? 'choose a square' : 'point it, or confirm'}.`
      : turn ? `Waiting for ${formatSeat(f, turn)}…` : 'Watching.',
    confirmLabel: c.whole ? `${nameOf(to!)} ${ARROWS[face!]}${next?.out.length ? ` · ${next.out.length} out` : ''}` : undefined,
    items,
    labels,
    board,
    out: last.filter((e) => e.type === 'out').map((e) => ({ at: String(e.at), owner: s.seats.indexOf(String(e.seat)) })),
    moves: s.moves,
  };
}
