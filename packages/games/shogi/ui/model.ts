// Shogi's semantic presentation model: the board and its pieces, what each player has in hand, the players, and what is said beside the board.
// Both renderers (through art.ts) and the mirror read it.
import { SEAT_SHAPES, type Frame, type Json, type ToGame } from '@boardgamecommons/core';
import { formatSeat, squareBoard, steps, type FigureSpot, type Item, type Label, type Reach, type Scene, type ShogiKind, type SquareBoard, type SquareMark } from '@boardgamecommons/presentation';
import { boardOf, called, dropped, from, KINDS, manOf, name as nameOf, PROMOTED, promotes, SQUARES as NUMBERS, to } from '../src/board.ts';
import type { Held, Move, View } from '../src/index.ts';
import { endingWords } from './events.ts';

/** How a piece looks to this player. */
type Look = { as: ShogiKind; promoted: boolean; theirs: boolean; ruler: boolean; simple: boolean };
export type Thing =
  | (Item & { kind: 'square' })
  | (Item & { kind: 'mark'; mark: SquareMark })
  | (Item & { kind: 'man' } & Look)
  /** One kind in your hand, to pick up from. */
  | (Item & { kind: 'hand' })
  /** Whether the piece is promoted. */
  | (Item & { kind: 'choice' } & Look)
  | (Item & { kind: 'seat'; theirs: boolean; ruler: boolean; simple: boolean; active: boolean })
  /** Something said beside the board: giving up, or winning by entering. */
  | (Item & { kind: 'tag'; can: boolean });
type Box = { x: number; y: number; w: number; h: number };
export type ShogiScene = Scene<Thing> & { board: SquareBoard; turned: boolean; stands: { you: Box; rival: Box } };

const SQUARES = NUMBERS.map(nameOf);
const at = (square: string): [number, number] => [9 - Number(square[0]), 'abcdefghi'.indexOf(square[1])];
/** What a player holds lies in this order, the strongest first. */
export const ORDER: Held[] = ['rook', 'bishop', 'gold', 'silver', 'knight', 'lance', 'pawn'];
const kindOf = (man: string) => KINDS[manOf(man) & 7] as Held;
/** A piece's own id, from the square it started on. */
const idOf = (man: string) => `man:${man.slice(-2)}`;
const some = (n: number, kind: string) => `${n} ${kind}${n > 1 ? 's' : ''}`;

/** What there is to draw in: the screen under a finger, or null for a mouse. */
export type Room = Reach;
/** The smallest a square may be under a finger, in CSS px. */
const FINGER = 44;

/** Where each kind in hand lies: in a row on a phone, and on a small table beside the board where there is room, as at a real one. */
function standOf(b: SquareBoard, narrow: boolean, side: 'you' | 'rival'): { box: Box; spot(kind: Held): Box } {
  if (narrow) {
    const box = side === 'you' ? { x: 4, y: b.y + b.size + 6, w: 412, h: 52 } : { x: 4, y: b.y - 56, w: 412, h: 50 };
    return { box, spot: (kind) => ({ x: box.x + 3 + ORDER.indexOf(kind) * 58, y: box.y, w: 58, h: box.h }) };
  }
  const box = side === 'you' ? { x: 962, y: 432, w: 214, h: 246 } : { x: 24, y: 22, w: 214, h: 246 };
  return {
    box,
    spot(kind) {
      const i = ORDER.indexOf(kind);
      // Two, then three, then two.
      const [row, col, of] = i < 2 ? [0, i, 2] : i < 5 ? [1, i - 2, 3] : [2, i - 5, 2];
      return { x: box.x + (box.w - of * 70) / 2 + col * 70, y: box.y + 6 + row * 78, w: 70, h: 78 };
    },
  };
}

function status(f: Frame, v: View, step: { from?: string; choices: unknown[] }): string {
  if (v.end) {
    const how = endingWords(v.end.how);
    return v.end.winner ? `Game over: ${formatSeat(f, v.end.winner)} won ${how}.` : `Game over: a draw, ${how}.`;
  }
  const again = v.seen === 3 ? 'Third time for this position: a fourth ends the game. ' : '';
  if (f.seat === null || !f.activeSeats.includes(f.seat)) return `${again}Waiting for ${formatSeat(f, v.toMove!)}…`;
  const first = `${again}${v.check ? 'You are in check. ' : ''}`;
  if (step.choices.length) return `${first}Promote it, or leave it as it is.`;
  if (step.from) return `${first}Choose where it goes.`;
  return `${first}Your turn: move a piece${v.hands[v.seats.indexOf(f.seat)].length ? ', or drop one from your hand' : ''}.`;
}

export function model({ frame: f, pending }: ToGame, narrow = false, local: string | null = null, extra?: unknown): ShogiScene {
  const v = f.view as unknown as View;
  const reach = (extra ?? null) as Room;
  const p = pending as Move | null;
  const me = f.seat !== null && f.seat === v.seats[1] ? 1 : 0;
  const turned = me === 1;
  const simple = v.signs === 'simple';
  const b = squareBoard({ n: 9, narrow, on: 'squares', turned, rim: narrow ? 2 : 28, above: 58 });
  // High Contrast keeps 16 px clear at each side.
  const small = reach !== null && b.cell * Math.min((reach.w - 32) / b.width, (reach.h - 16) / b.height) < FINGER;
  const box = (square: string) => b.box(...at(square));
  const on = new Map(SQUARES.map((square, i) => [square, v.board[i]]));
  const sideOf = (man: string) => manOf(man) >> 4;
  const look = (man: string): Look => ({ as: KINDS[(manOf(man) & 7) || 8], promoted: man[0] === '+', theirs: sideOf(man) !== me, ruler: sideOf(man) === 1, simple });
  const whose = (man: string) => (f.seat === null ? `${formatSeat(f, v.seats[sideOf(man)])}’s` : sideOf(man) === me ? 'your' : 'their');

  // Only moves of the pieces go from place to place. The rest have tags of their own.
  const rest = new Map<string, number>();
  const plays: Json[] = [];
  const twice = new Set<string>();
  const seenOnce = new Set<string>();
  f.legalMoves.forEach((raw, i) => {
    const m = raw as Move;
    if (m.kind !== 'move' && m.kind !== 'drop') return void rest.set(m.kind, i);
    plays.push(raw);
    if (m.kind !== 'move') return;
    const way = m.from + m.to;
    (seenOnce.has(way) ? twice : seenOnce).add(way);
  });
  const walk = steps<Move>({ frame: { ...f, legalMoves: plays }, pending: p?.kind === 'move' || p?.kind === 'drop' ? pending : null }, local, (m) =>
    m.kind === 'move' ? { path: [m.from, m.to], ...(twice.has(m.from + m.to) ? { choice: m.promote ? 'promote' : 'stay' } : {}) }
    : m.kind === 'drop' ? { path: [`hand:${m.man}`, m.to] }
    : { path: [] });
  const lifted = walk.from?.startsWith('hand:') ? (walk.from.slice(5) as Held) : null;

  const marks: Thing[] = [];
  const mark = (square: string, mark: SquareMark) => marks.push({ id: `mark:${mark}:${square}`, kind: 'mark', ...box(square), label: '', mark });
  const last = [...f.log].reverse().flatMap((e) => e.events).find((e) => e.type === 'moved' || e.type === 'dropped');
  if (last && !walk.from) {
    if (last.from) mark(String(last.from), 'from');
    mark(String(last.to), 'to');
  }
  const king = (side: number) => SQUARES.find((s) => on.get(s)?.[0] === 'Kk'[side])!;
  const checked = v.check ? king(v.ply % 2) : undefined;
  if (checked) mark(checked, 'check');
  if (walk.at && !walk.at.startsWith('hand:')) mark(walk.at, 'held');

  const beaten = v.end?.winner ? 1 - v.seats.indexOf(v.end.winner) : -1;
  const onto = walk.onto.map((square) => `square:${square}`);
  const pieces: Thing[] = [];
  const shown = new Map<string, string>();
  const man = (text: string, spot: Box, more: Omit<Partial<Item>, 'kind'> = {}) => pieces.push({ id: idOf(text), kind: 'man', ...spot, ...look(text), label: '', stuff: 'wood', raise: 8, ...more });
  for (const square of SQUARES) {
    const text = on.get(square);
    // Taken once the move is played, but out of the way while the piece in hand stands on its square.
    if (!text || square === walk.from || square === walk.at) continue;
    shown.set(square, text);
    man(text, box(square), { draggable: walk.lifts(square), onto, tilt: text[0] === 'Kk'[beaten] ? 24 : 0 });
  }

  // What each player holds. The one taken last is on top, and is the next to go.
  const stands = { you: standOf(b, narrow, 'you'), rival: standOf(b, narrow, 'rival') };
  const labels: Label[] = [];
  const slots: Thing[] = [];
  const size = narrow ? 45 : 66;
  let top: string | undefined;
  for (const side of [me ^ 1, me] as const) {
    const stand = side === me ? stands.you : stands.rival;
    for (const kind of ORDER) {
      const held = v.hands[side].filter((m) => kindOf(m) === kind);
      const spot = stand.spot(kind);
      const mine = side === me && f.seat !== null;
      const place = `hand:${kind}`;
      const taking = mine && lifted === kind;
      const left = held.length - (taking && walk.at !== place ? 1 : 0);
      held.forEach((m, i) => {
        if (taking && i === held.length - 1) return void (top = m);
        const pile = Math.min(i, 2) * (narrow ? 1.5 : 3);
        man(m, { x: spot.x + (spot.w - size) / 2 - pile - (held.length > 1 ? 3 : 0), y: spot.y + (spot.h - size) / 2 - pile, w: size, h: size }, { draggable: mine && i === held.length - 1 && walk.lifts(place), onto });
      });
      if (left > 1) labels.push({ id: `count:${side}:${kind}`, x: spot.x + spot.w - (narrow ? 9 : 10), y: spot.y + spot.h - (narrow ? 11 : 16), text: String(left), size: narrow ? 17 : 21, look: 'badge' });
      if (mine && held.length) {
        const topOne = idOf(held[held.length - 1]);
        slots.push({ id: place, kind: 'hand', ...spot, label: `${some(held.length, kind)} in your hand`, short: kind, raise: 0, data: { hand: kind }, brings: walk.lifts(place) || taking ? topOne : undefined, ...walk.tap(place) });
      }
    }
  }
  if (walk.from) {
    const text = lifted ? top! : on.get(walk.from)!;
    const waiting = p?.kind === 'move' && p.promote ? `+${text}` : text;
    const spot = walk.at!.startsWith('hand:') ? stands.you.spot(lifted!) : box(walk.at!);
    const own = walk.at!.startsWith('hand:') ? { x: spot.x + (spot.w - size) / 2, y: spot.y + (spot.h - size) / 2, w: size, h: size } : spot;
    if (!walk.at!.startsWith('hand:')) shown.set(walk.at!, waiting);
    man(waiting, own, { draggable: true, onto, selected: true });
  }

  const squares: Thing[] = SQUARES.map((square) => {
    const tap = walk.tap(square);
    const goes = walk.goes(square) && !tap.selected;
    const text = shown.get(square);
    const takes = goes && on.get(square);
    if (goes) mark(square, takes ? 'take' : 'go');
    const what = text ? `${whose(text)} ${called(manOf(text))}${square === checked ? ', in check' : ''}` : 'empty';
    // Anything else a player tries is a move the rules refuse, in their own words. So every square can be reached, and heard, by keyboard.
    const tried: Json | undefined = f.seat === null || v.end ? undefined : lifted ? { kind: 'drop', man: lifted, to: square } : { kind: 'move', from: walk.from ?? square, to: square };
    return {
      id: `square:${square}`, kind: 'square', ...box(square), rest: box(square), raise: 0, short: square, data: { square, ...(!walk.from && walk.lifts(square) ? { lifts: 'true' } : {}) }, dropTarget: walk.goes(square),
      label: `${square}, ${what}${goes ? (takes ? ', take it' : lifted ? ', drop it here' : ', move here') : ''}`,
      brings: text && (walk.lifts(square) || square === walk.at) ? idOf(text) : undefined,
      ...(tap.select !== undefined || tap.move !== undefined ? tap : tried ? { move: tried } : {}),
    };
  });

  const choices: Thing[] = [];
  if (walk.choices.length) {
    const [cx, cy] = b.centre(...at(walk.at!));
    const wide = b.cell * 1.5;
    const left = Math.max(b.x, Math.min(b.x + b.size - wide * 2, cx - wide));
    // Above the square, or below where there is no room.
    const y = cy - b.cell / 2 - wide - 4 > b.y ? cy - b.cell / 2 - wide - 4 : cy + b.cell / 2 + 4;
    const text = on.get(walk.from!)!;
    [...walk.choices].sort((q) => (q.choice === 'promote' ? -1 : 1)).forEach(({ choice, tap }, i) =>
      choices.push({ id: `choice:${choice}`, kind: 'choice', x: left + i * wide, y, w: wide, h: wide, ...look(text), promoted: choice === 'promote', label: choice === 'promote' ? `Promote to ${called(manOf(text) + PROMOTED)}` : `Leave as ${called(manOf(text))}`, raise: 6, ...tap }));
  }

  if (!narrow)
    for (let k = 0; k < 9; k++)
      labels.push(
        { id: `file:${k}`, x: b.centre(k, 0)[0], y: b.y - 14, text: String(9 - k), size: 16, colour: '#3f2712' },
        { id: `rank:${k}`, x: b.x + b.size + 14, y: b.centre(0, k)[1], text: 'abcdefghi'[k], size: 16, colour: '#3f2712' },
      );

  const figures: FigureSpot[] = [];
  const seats: Thing[] = v.seats.map((seat, i) => {
    const { feet, ...plate } = b.plates[i === me ? 'you' : 'rival'];
    figures.push({ seat, ...feet });
    const name = formatSeat(f, seat);
    const tx = plate.x + (narrow ? 54 : 78);
    labels.push({ id: `name:${i}`, x: tx, y: plate.y + plate.h / 2, text: name, size: narrow ? 15 : 21, align: 'start', look: 'strong', fit: plate.w - (tx - plate.x) - 10 });
    const held = ORDER.flatMap((kind) => ((n) => (n ? [some(n, kind)] : []))(v.hands[i].filter((m) => kindOf(m) === kind).length));
    return { id: `seat:${i}`, kind: 'seat', ...plate, theirs: i !== me, ruler: i === 1, simple, active: f.activeSeats.includes(seat), label: `${SEAT_SHAPES[i]} ${name}: plays ${i ? 'second' : 'first'}${held.length ? `, has ${held.join(', ')} in hand` : ', nothing in hand'}` };
  });

  const tags: Thing[] = [];
  const tag = (spot: Box, kind: 'enter' | 'resign', text: string, about: string) => {
    const moveIndex = rest.get(kind);
    const selected = p?.kind === kind;
    tags.push({ id: `tag:${kind}`, kind: 'tag', ...spot, label: text, move: { kind }, moveIndex, about, selected, raise: 4, can: moveIndex !== undefined });
    labels.push({ id: `tag:${kind}`, x: spot.x + spot.w / 2, y: spot.y + spot.h / 2 - (selected ? 4 : 0), text, size: narrow ? 16 : 21, look: 'strong', colour: '#2a1c10', fit: spot.w - 6 });
  };
  if (f.seat !== null && !v.end) {
    const rank = at(king(me))[1];
    // Winning by entering is rare, so its tag comes out once a king is far enough on.
    const near = me ? rank > 5 : rank < 3;
    const low = b.height - 58;
    if (near) tag(narrow ? { x: 346, y: low, w: 68, h: 50 } : { x: 31, y: 286, w: 200, h: 56 }, 'enter', 'Enter', 'You win if your king and ten other pieces are in the far three ranks, with enough points and no check.');
    tag(narrow ? (near ? { x: 274, y: low, w: 68, h: 50 } : { x: 290, y: low, w: 124, h: 50 }) : { x: 31, y: 354, w: 200, h: 56 }, 'resign', 'Resign', 'The game ends now, and the other player wins.');
  }

  let confirmLabel: string | undefined;
  if (p?.kind === 'move' || p?.kind === 'drop') {
    const board = boardOf(v);
    const legal = board.legal();
    const ply = legal.find((m) => nameOf(to(m)) === p.to && (p.kind === 'drop' ? KINDS[dropped(m)] === p.man && dropped(m) > 0 : !dropped(m) && nameOf(from(m)) === p.from && promotes(m) === (p.promote ?? false)));
    if (ply !== undefined) confirmLabel = `Play ${board.written(ply, legal)}`;
  } else if (p) confirmLabel = p.kind === 'resign' ? 'Resign' : 'Win by entering';

  return {
    width: b.width, height: b.height, board: b, turned, stands: { you: stands.you.box, rival: stands.rival.box },
    status: status(f, v, walk),
    confirmLabel,
    items: [...marks, ...seats, ...pieces, ...squares, ...slots, ...tags, ...choices],
    labels,
    figures,
    aim: small,
  };
}
