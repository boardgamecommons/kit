// Chinese Chess's semantic presentation model: the board and its pieces, the players and what they have taken, the score sheet, and what is said
// beside the board. Both renderers (through art.ts) and the mirror read it.
import { SEAT_SHAPES, type Frame, type Json, type ToGame } from '@boardgamecommons/core';
import { formatSeat, inTray, squareBoard, steps, type FigureSpot, type Item, type Label, type Reach, type Scene, type SquareBoard, type SquareMark, type XiangqiKind } from '@boardgamecommons/presentation';
import { boardOf, KINDS, manOf, nameAt, pointOf } from '../src/board.ts';
import type { Move, View } from '../src/index.ts';
import { endingWords } from './events.ts';

type Side = 'red' | 'black';
export type Thing =
  | (Item & { kind: 'point' })
  | (Item & { kind: 'mark'; mark: SquareMark })
  | (Item & { kind: 'man'; side: Side; as: XiangqiKind; simple: boolean })
  | (Item & { kind: 'seat'; side: Side; simple: boolean; active: boolean })
  /** Something said beside the board: a draw offered or taken, or giving up. */
  | (Item & { kind: 'tag'; can: boolean })
  /** The moves so far, as they are written. */
  | (Item & { kind: 'sheet' });
export type XiangqiScene = Scene<Thing> & { board: SquareBoard; turned: boolean };

const POINTS = Array.from({ length: 90 }, (_, i) => nameAt(i % 9, Math.floor(i / 9)));
const at = (point: string): [number, number] => [point.charCodeAt(0) - 97, 10 - Number(point.slice(1))];
const sideOf = (man: string): Side => (man[0] > 'Z' ? 'black' : 'red');
const kindOf = (man: string): XiangqiKind => KINDS[manOf(man[0]) & 7];
/** A piece's own id, from the point it started on. */
const idOf = (man: string) => `man:${man.slice(1)}`;
/** The order taken pieces lie in. */
const ORDER: XiangqiKind[] = ['soldier', 'advisor', 'elephant', 'horse', 'cannon', 'chariot'];

/** What there is to draw in: the screen under a finger, or null for a mouse, and how large the player likes their text. */
export type Room = { reach: Reach; text: number };
/** The smallest a point may be under a finger, in CSS px. */
const FINGER = 44;

const DRAWS = {
  accept: { text: 'Accept draw', confirm: 'Accept the draw', about: 'The game ends now, and nobody loses.' },
  offer: { text: 'Offer draw', confirm: 'Offer a draw', about: 'Offer it, then make your move. They answer on their turn.' },
} as const;

/** How a move that brings a position back for the third time would end the game, for the player making it. */
function closes(v: View, me: string | null, p: Move | null): { short: string; long: string } | null {
  const end = p?.kind === 'move' ? v.last.find((m) => m.from === p.from && m.to === p.to) : undefined;
  if (!end) return null;
  const lead = 'This position has come up twice already. A third time ends the game: ';
  if (end.winner === null) return { short: 'and draw', long: `${lead}a draw.` };
  if (end.winner === me) return { short: 'and win', long: `${lead}you win, ${endingWords(end.how)}.` };
  return { short: 'and lose', long: `${lead}you lose, because you kept ${end.how === 'perpetual-check' ? 'giving check' : 'chasing the same piece'}.` };
}

function status(f: Frame, v: View, from: string | undefined, warning: string | undefined): string {
  if (v.end) {
    const how = endingWords(v.end.how);
    return v.end.winner ? `Game over: ${formatSeat(f, v.end.winner)} won ${how}.` : `Game over: a draw, ${how}.`;
  }
  const mine = v.offer !== null && v.offer === f.seat;
  if (f.seat === null || !f.activeSeats.includes(f.seat)) return `${mine ? 'You offered a draw. ' : ''}Waiting for ${formatSeat(f, v.toMove!)}…`;
  if (warning) return warning;
  const first = `${v.offer !== null && !mine ? 'They offer a draw. ' : ''}${v.check ? 'You are in check. ' : ''}`;
  if (from) return `${first}Choose where it goes.`;
  return `${first}${mine ? 'Your offer stands. Now move' : 'Your turn: move'} a ${f.seat === v.seats[0] ? 'red' : 'black'} piece.`;
}

export function model({ frame: f, pending }: ToGame, narrow = false, local: string | null = null, extra?: unknown): XiangqiScene {
  const v = f.view as unknown as View;
  const room = (extra ?? { reach: null, text: 1 }) as Room;
  const p = pending as Move | null;
  const turned = f.seat !== null && f.seat === v.seats[1];
  const mine: Side = turned ? 'black' : 'red';
  const simple = v.signs === 'simple';
  const b = squareBoard({ n: 9, rows: 10, narrow, on: 'crossings', turned, rim: narrow ? 6 : 28 });
  // A phone held sideways has no room for small print, and one whose points are smaller than a fingertip gets the lens. High Contrast
  // keeps 16 px clear at each side.
  const short = room.reach !== null && room.reach.h < 500;
  const small = room.reach !== null && b.cell * Math.min((room.reach.w - 32) / b.width, (room.reach.h - 16) / b.height) < FINGER;
  const box = (point: string) => b.box(...at(point));
  const cells = v.board.cells as (string | null)[];
  const on = new Map(POINTS.map((point, i) => [point, cells[i]]));
  /** Players count files from their own right, and rows from their own side. */
  const file = (x: number) => (turned ? x + 1 : 9 - x);
  const called = (point: string) => ((x, y) => [file(x), turned ? y + 1 : 10 - y])(...at(point));

  // Only moves of the pieces go from point to point. The rest have tags of their own.
  const rest = new Map<string, number>();
  f.legalMoves.forEach((m, i) => (m as Move).kind !== 'move' && rest.set((m as Move).kind, i));
  const walk = steps<Move>({ frame: { ...f, legalMoves: f.legalMoves.filter((m) => (m as Move).kind === 'move') }, pending: p?.kind === 'move' ? pending : null }, local, (m) => (m.kind === 'move' ? { path: [m.from, m.to] } : { path: [] }));

  const marks: Thing[] = [];
  const mark = (point: string, mark: SquareMark) => marks.push({ id: `mark:${mark}:${point}`, kind: 'mark', ...box(point), label: '', mark });
  const last = [...f.log].reverse().flatMap((e) => e.events).find((e) => e.type === 'moved');
  if (last && !walk.from) (mark(String(last.from), 'from'), mark(String(last.to), 'to'));
  const checked = v.check ? POINTS.find((s) => on.get(s)?.[0] === (v.ply % 2 ? 'g' : 'G')) : undefined;
  if (checked) mark(checked, 'check');
  if (walk.at) mark(walk.at, 'held');

  // Pieces nearer the player lie in front, and the one in hand over them all.
  const fallen = v.end?.winner ? (v.end.winner === v.seats[0] ? 'g' : 'G') : '';
  const men = POINTS.flatMap((point) => {
    const man = on.get(point);
    if (!man) return [];
    const hand = point === walk.from;
    // Taken once the move is played, but out of the way while the piece in hand stands on its point.
    if (!hand && point === walk.at) return [];
    return [{ man, point: hand ? walk.at! : point, hand }];
  }).sort((q, r) => Number(q.hand) - Number(r.hand) || box(q.point).y - box(r.point).y);
  const shown = new Map(men.map((m) => [m.point, m.man]));
  const onto = walk.onto.map((point) => `point:${point}`);
  const pieces: Thing[] = men.map(({ man, point, hand }) => ({
    id: idOf(man), kind: 'man', ...box(point), side: sideOf(man), as: kindOf(man), simple, label: '', stuff: 'wood', raise: 8,
    draggable: hand || walk.lifts(point), onto, selected: hand, tilt: man[0] === fallen ? 90 : 0,
  }));

  const points: Thing[] = POINTS.map((point) => {
    const tap = walk.tap(point);
    const goes = walk.goes(point) && !tap.selected;
    const man = shown.get(point);
    const takes = goes && on.get(point);
    if (goes) mark(point, takes ? 'take' : 'go');
    const what = man ? `${sideOf(man)} ${kindOf(man)}${point === checked ? ', in check' : ''}` : 'empty';
    const [column, row] = called(point);
    const ends = goes && walk.from ? closes(v, f.seat, { kind: 'move', from: walk.from, to: point }) : null;
    // Anything else a player tries is a move the rules refuse, in their own words. So every point can be reached, and heard, by keyboard.
    const tried: Json | undefined = f.seat === null || v.end ? undefined : { kind: 'move', from: walk.from ?? point, to: point };
    return {
      id: `point:${point}`, kind: 'point', ...box(point), rest: box(point), raise: 0, short: `${column}–${row}`, data: { point, ...(!walk.from && walk.lifts(point) ? { lifts: 'true' } : {}) }, dropTarget: walk.goes(point),
      label: `File ${column}, row ${row}, ${what}${goes ? (takes ? ', take it' : ', move here') : ''}${ends ? ` ${ends.short}` : ''}`,
      brings: man && (walk.lifts(point) || point === walk.at) ? idOf(man) : undefined,
      ...(tap.select !== undefined || tap.move !== undefined ? tap : tried ? { move: tried } : {}),
    };
  });

  const labels: Label[] = [];
  // Files are numbered along each player's own edge, from that player's right, as moves are written.
  if (!short)
    for (let x = 0; x < 9; x++) {
      const [near, far] = turned ? [x + 1, 9 - x] : [9 - x, x + 1];
      const [cx] = b.centre(x, 0);
      const [size, gap] = narrow ? [11, 14] : [16, 13];
      // On a phone they stand on the cloth, whose own ink suits every theme.
      const ink = narrow ? {} : { colour: '#4a1f12' };
      labels.push({ id: `near:${x}`, x: cx, y: b.y + b.tall + gap, text: String(near), size, ...ink });
      // A phone has no room for the other player's: their figure stands there.
      if (!narrow) labels.push({ id: `far:${x}`, x: cx, y: b.y - gap, text: String(far), size, ...ink });
    }

  const figures: FigureSpot[] = [];
  const trays: Thing[] = [];
  const seats: Thing[] = v.seats.map((seat, i) => {
    const side: Side = i ? 'black' : 'red';
    const place = side === mine ? 'you' : 'rival';
    const { feet, ...plate } = b.plates[place];
    figures.push({ seat, ...feet });
    const name = formatSeat(f, seat);
    const tx = plate.x + (narrow ? 52 : 76);
    labels.push({ id: `name:${i}`, x: tx, y: plate.y + plate.h / 2, text: name, size: narrow ? 15 : 21, align: 'start', look: 'strong', fit: plate.w - (tx - plate.x) - 10 });
    const taken = v.taken.filter((man) => sideOf(man) !== side).map((man) => ({ man, as: kindOf(man) })).sort((q, r) => ORDER.indexOf(q.as) - ORDER.indexOf(r.as));
    inTray(b.trays[place], taken.length, narrow ? 30 : 46).forEach((spot, k) => {
      const { man, as } = taken[k];
      trays.push({ id: idOf(man), kind: 'man', ...spot, side: sideOf(man), as, simple, label: '', stuff: 'wood', tilt: 0 });
    });
    const list = [...new Set(taken.map((t) => t.as))].map((as) => ((n) => `${n} ${as}${n > 1 ? 's' : ''}`)(taken.filter((t) => t.as === as).length));
    return { id: `seat:${i}`, kind: 'seat', ...plate, side, simple, active: f.activeSeats.includes(seat), label: `${SEAT_SHAPES[i]} ${name}: ${side}${list.length ? `, has taken ${list.join(', ')}` : ''}` };
  });

  const tags: Thing[] = [];
  const tag = (place: number, kind: Move['kind'], text: string, about: string) => {
    const moveIndex = rest.get(kind);
    const spot = b.tags[place];
    const selected = p?.kind === kind;
    tags.push({ id: `tag:${kind}`, kind: 'tag', ...spot, label: text, move: { kind }, moveIndex, about, selected, raise: 4, can: moveIndex !== undefined });
    labels.push({ id: `tag:${kind}`, x: spot.x + spot.w / 2, y: spot.y + spot.h / 2 - (selected ? 4 : 0), text, size: narrow ? 16 : 21, look: 'strong', colour: '#2a1c10', fit: spot.w - 12 });
  };
  if (f.seat !== null && !v.end) {
    const draw = rest.has('accept') ? 'accept' : 'offer';
    tag(1, draw, DRAWS[draw].text, DRAWS[draw].about);
    tag(0, 'resign', 'Resign', 'The game ends now, and the other player wins.');
  }

  // The score sheet. A small screen has the same list in the log.
  const sheet: Thing[] = [];
  if (!narrow && !short) {
    const [x, y, w, h] = [24, 30, 214, 264];
    sheet.push({ id: 'sheet', kind: 'sheet', x, y, w, h, label: '' });
    const line = 24 * room.text;
    const fits = Math.max(1, Math.floor((h - 20) / line));
    const played = f.log.flatMap((e) => e.events).filter((e) => e.type === 'moved').map((e) => String(e.written));
    const rows = Math.ceil(played.length / 2);
    for (let k = Math.max(0, rows - fits), n = 0; k < rows; k++, n++) {
      const ly = y + 10 + line * (n + 0.5);
      labels.push({ id: `no:${k}`, x: x + 36, y: ly, text: `${k + 1}`, size: 14, align: 'end', colour: '#75624a' });
      for (const j of [0, 1]) {
        const text = played[k * 2 + j];
        if (text) labels.push({ id: `move:${k * 2 + j}`, x: x + 50 + j * 82, y: ly, text, size: 16, align: 'start', colour: '#2f2419', look: k * 2 + j === played.length - 1 ? 'strong' : 'plain', fit: 78 });
      }
    }
  }

  const ending = closes(v, f.seat, p);
  let confirmLabel: string | undefined;
  if (p?.kind === 'move') {
    if (walk.whole) confirmLabel = `Play ${boardOf(v).written(pointOf(p.from) | (pointOf(p.to) << 8))}${ending ? ` ${ending.short}` : ''}`;
  } else if (p) confirmLabel = p.kind === 'resign' ? 'Resign' : DRAWS[p.kind].confirm;

  return {
    width: b.width, height: b.height, board: b, turned,
    status: status(f, v, walk.from, ending?.long),
    confirmLabel,
    items: [...sheet, ...marks, ...seats, ...pieces, ...trays, ...points, ...tags],
    labels,
    figures,
    aim: small,
  };
}
