// Chess's semantic presentation model: the board and its men, the players and what they have taken, the score sheet, and what is said beside the
// board. Both renderers (through art.ts) and the mirror read it.
import { SEAT_SHAPES, type Frame, type Json, type ToGame } from '@boardgamecommons/core';
import { formatSeat, inTray, squareBoard, standing, steps, type Chessman, type FigureSpot, type Item, type Label, type Reach, type Scene, type Shade, type SquareBoard, type SquareMark } from '@boardgamecommons/presentation';
import { boardOf, from, KINDS, manOf, square as numberOf, to } from '../src/board.ts';
import type { Move, View } from '../src/index.ts';
import { endingWords } from './events.ts';

export type Thing =
  | (Item & { kind: 'square' })
  | (Item & { kind: 'mark'; mark: SquareMark })
  | (Item & { kind: 'man'; dim?: boolean; shade: Shade; as: Chessman })
  /** What a pawn may become. */
  | (Item & { kind: 'choice'; shade: Shade; as: Chessman })
  | (Item & { kind: 'seat'; shade: Shade; active: boolean })
  /** Something said beside the board: a draw offered, taken or claimed, or giving up. */
  | (Item & { kind: 'tag'; can: boolean })
  /** The moves so far, in standard notation. */
  | (Item & { kind: 'sheet' });
export type ChessScene = Scene<Thing> & { board: SquareBoard; turned: boolean };

const SQUARES = Array.from({ length: 64 }, (_, i) => `${'abcdefgh'[i % 8]}${8 - (i >> 3)}`);
const at = (square: string): [number, number] => [square.charCodeAt(0) - 97, 8 - Number(square[1])];
/** What each kind is usually counted as. */
export const WORTH: Record<Chessman, number> = { pawn: 1, knight: 3, bishop: 3, rook: 5, queen: 9, king: 0 };
const shadeOf = (man: string): Shade => (man[0] > 'Z' ? 'black' : 'white');
const kindOf = (man: string): Chessman => KINDS[manOf(man[0]) & 7];
/** A man's own id, from the square he started on. */
const idOf = (man: string) => `man:${man.slice(1)}`;

/** What there is to draw in: the screen under a finger, or null for a mouse, and how large the player likes their text. */
export type Room = { reach: Reach; text: number };
/** The smallest a square may be under a finger, in CSS px. */
const FINGER = 44;

const DRAWS = {
  accept: { text: 'Accept draw', confirm: 'Accept the draw', about: 'The game ends now, and nobody loses.' },
  claim: { text: 'Claim draw', confirm: 'Claim the draw', about: 'The same position three times, or fifty moves each with nothing taken and no pawn moved, is a draw for the asking.' },
  offer: { text: 'Offer draw', confirm: 'Offer a draw', about: 'Offer it, then make your move. They answer on their turn.' },
} as const;

function status(f: Frame, v: View, step: { from?: string; choices: unknown[] }): string {
  if (v.end) {
    const how = endingWords(v.end.how);
    return v.end.winner ? `Game over: ${formatSeat(f, v.end.winner)} won ${how}.` : `Game over: a draw, ${how}.`;
  }
  const mine = v.offer !== null && v.offer === f.seat;
  if (f.seat === null || !f.activeSeats.includes(f.seat)) return `${mine ? 'You offered a draw. ' : ''}Waiting for ${formatSeat(f, v.toMove!)}…`;
  const first = `${v.offer !== null && !mine ? 'They offer a draw. ' : ''}${v.check ? 'You are in check. ' : ''}`;
  if (step.choices.length) return `${first}Choose what your pawn becomes.`;
  if (step.from) return `${first}Choose where it goes.`;
  return `${first}${mine ? 'Your offer stands. Now move' : 'Your turn: move'} a ${f.seat === v.seats[0] ? 'white' : 'black'} piece.`;
}

export function model({ frame: f, pending }: ToGame, narrow = false, local: string | null = null, extra?: unknown): ChessScene {
  const v = f.view as unknown as View;
  const room = (extra ?? { reach: null, text: 1 }) as Room;
  const p = pending as Move | null;
  const turned = f.seat !== null && f.seat === v.seats[1];
  const mine: Shade = turned ? 'black' : 'white';
  const yours = f.seat !== null && f.activeSeats.includes(f.seat);
  const b = squareBoard({ n: 8, narrow, on: 'squares', turned, rim: narrow ? 6 : 28 });
  // A phone held sideways has no room for small print, and one whose squares are smaller than a fingertip gets the lens. High Contrast
  // keeps 16 px clear at each side.
  const short = room.reach !== null && room.reach.h < 500;
  const small = room.reach !== null && b.cell * Math.min((room.reach.w - 32) / b.width, (room.reach.h - 16) / b.height) < FINGER;
  const box = (square: string) => b.box(...at(square));
  const cells = v.board.cells as (string | null)[];
  const on = new Map(SQUARES.map((square, i) => [square, cells[i]]));

  // Only moves of the men go from square to square. The rest have tags of their own.
  const rest = new Map<string, number>();
  f.legalMoves.forEach((m, i) => (m as Move).kind !== 'move' && rest.set((m as Move).kind, i));
  const walk = steps<Move>({ frame: { ...f, legalMoves: f.legalMoves.filter((m) => (m as Move).kind === 'move') }, pending: p?.kind === 'move' ? pending : null }, local, (m) => (m.kind === 'move' ? { path: [m.from, m.to], choice: m.becomes } : { path: [] }));

  const marks: Thing[] = [];
  const mark = (square: string, mark: SquareMark) => marks.push({ id: `mark:${mark}:${square}`, kind: 'mark', ...box(square), label: '', mark });
  const last = [...f.log].reverse().flatMap((e) => e.events).find((e) => e.type === 'moved');
  if (last && !walk.from) (mark(String(last.from), 'from'), mark(String(last.to), 'to'));
  const board = boardOf(v);
  const checked = v.check ? SQUARES.find((s) => on.get(s)?.[0] === (board.side ? 'k' : 'K')) : undefined;
  if (checked) mark(checked, 'check');
  if (walk.at) mark(walk.at, 'held');

  // The loser's king lies on its side.
  const fallen = v.end?.winner ? (v.end.winner === v.seats[0] ? 'k' : 'K') : '';
  // Men nearer the player stand in front.
  const men = SQUARES.flatMap((square) => {
    const man = on.get(square);
    if (!man) return [];
    const hand = square === walk.from;
    // Taken once the move is played, but out of the way while the man in hand stands on its square.
    if (!hand && square === walk.at) return [];
    return [{ man, square: hand ? walk.at! : square, hand }];
  }).sort((q, r) => box(q.square).y - box(r.square).y || Number(q.hand) - Number(r.hand));
  const shown = new Map(men.map((m) => [m.square, m.man]));
  const onto = walk.onto.map((square) => `square:${square}`);
  const pieces: Thing[] = men.map(({ man, square, hand }) => ({
    id: idOf(man), kind: 'man', ...standing(box(square)), shade: shadeOf(man), as: kindOf(man), label: '', stuff: 'wood', raise: 8,
    dim: yours && shadeOf(man) === mine && !hand && !walk.lifts(square), draggable: hand || walk.lifts(square), onto, selected: hand, tilt: man[0] === fallen ? 90 : 0,
  }));

  const squares: Thing[] = SQUARES.map((square) => {
    const tap = walk.tap(square);
    const goes = walk.goes(square) && !tap.selected;
    const man = shown.get(square);
    const takes = goes && (on.get(square) || (walk.from && kindOf(on.get(walk.from)!) === 'pawn' && walk.from[0] !== square[0]));
    if (goes) mark(square, takes ? 'take' : 'go');
    const what = man ? `${shadeOf(man)} ${kindOf(man)}${square === checked ? ', in check' : ''}` : 'empty';
    // Anything else a player tries is a move the rules refuse, in their own words. So every square can be reached, and heard, by keyboard.
    const tried: Json | undefined = f.seat === null || v.end ? undefined : { kind: 'move', from: walk.from ?? square, to: square };
    return {
      id: `square:${square}`, kind: 'square', ...box(square), rest: box(square), raise: 0, short: square, data: { square, ...(!walk.from && walk.lifts(square) ? { lifts: 'true' } : {}) }, dropTarget: walk.goes(square),
      label: `${square}, ${what}${goes ? (takes ? ', take it' : ', move here') : ''}`,
      brings: man && (walk.lifts(square) || square === walk.at) ? idOf(man) : undefined,
      ...(tap.select !== undefined || tap.move !== undefined ? tap : tried ? { move: tried } : {}),
    };
  });

  const [cx] = walk.choices.length ? b.centre(...at(walk.at!)) : [0];
  const wide = b.cell * 1.3;
  const left = Math.max(b.x, Math.min(b.x + b.size - wide * walk.choices.length, cx - (wide * walk.choices.length) / 2));
  const choices: Thing[] = walk.choices.map(({ choice, tap }, i) => ({
    id: `choice:${choice}`, kind: 'choice', x: left + i * wide, y: b.y + b.size / 2 - wide / 2, w: wide, h: wide, label: `Becomes a ${choice}`, shade: mine, as: choice as Chessman, raise: 6, ...tap,
  }));

  const labels: Label[] = [];
  const wood = '#f0dfc0';
  if (!narrow && !short)
    for (let k = 0; k < 8; k++)
      labels.push(
        { id: `col:${k}`, x: b.centre(k, 0)[0], y: b.y + b.size + 14, text: 'abcdefgh'[k], size: 16, colour: wood },
        { id: `row:${k}`, x: b.x - 14, y: b.centre(0, k)[1], text: String(8 - k), size: 16, colour: wood },
      );

  // What each side has taken, and who is ahead on the usual count. Counted from the board, so that a promoted pawn counts as what it is.
  const sum = (shade: Shade) => cells.reduce((n, man) => n + (man && shadeOf(man) === shade ? WORTH[kindOf(man)] : 0), 0);
  const ahead = { white: sum('white') - sum('black'), black: sum('black') - sum('white') };
  const figures: FigureSpot[] = [];
  const trays: Thing[] = [];
  const seats: Thing[] = v.seats.map((seat, i) => {
    const shade: Shade = i ? 'black' : 'white';
    const side = shade === mine ? 'you' : 'rival';
    const { feet, ...plate } = b.plates[side];
    figures.push({ seat, ...feet, tone: i ? '#3b332d' : '#e4d3b2' });
    const name = formatSeat(f, seat);
    const tx = plate.x + (narrow ? 50 : 72);
    const lead = ahead[shade] > 0 ? `+${ahead[shade]}` : '';
    labels.push({ id: `name:${i}`, x: tx, y: plate.y + plate.h / 2, text: name, size: narrow ? 15 : 21, align: 'start', look: 'strong', fit: plate.w - (tx - plate.x) - (lead ? (narrow ? 44 : 60) : 10) });
    if (lead) labels.push({ id: `lead:${i}`, x: plate.x + plate.w - 12, y: plate.y + plate.h / 2, text: lead, size: narrow ? 17 : 23, align: 'end', look: 'strong' });
    // Pawns first, then up to the queen, as players sort them.
    const taken = v.taken.filter((man) => shadeOf(man) !== shade).map((man) => ({ man, as: kindOf(man) })).sort((q, r) => WORTH[q.as] - WORTH[r.as]);
    inTray(b.trays[side], taken.length, narrow ? 44 : 66).forEach((spot, k) => {
      const { man, as } = taken[k];
      trays.push({ id: idOf(man), kind: 'man', ...spot, shade: shadeOf(man), as, label: '', stuff: 'wood', tilt: 0 });
    });
    const list = [...new Set(taken.map((t) => t.as))].map((as) => ((n) => `${n} ${as}${n > 1 ? 's' : ''}`)(taken.filter((t) => t.as === as).length));
    return { id: `seat:${i}`, kind: 'seat', ...plate, shade, active: f.activeSeats.includes(seat), label: `${SEAT_SHAPES[i]} ${name}: ${shade}${lead ? `, ahead by ${ahead[shade]}` : ''}${list.length ? `, has taken ${list.join(', ')}` : ''}` };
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
    const draw = rest.has('accept') ? 'accept' : rest.has('claim') ? 'claim' : 'offer';
    tag(1, draw, DRAWS[draw].text, DRAWS[draw].about);
    tag(0, 'resign', 'Resign', 'The game ends now, and the other player wins.');
  }

  // The score sheet. A small screen has the same list in the log.
  const sheet: Thing[] = [];
  if (!narrow && !short) {
    const [x, y, w, h] = [24, 30, 214, 264];
    sheet.push({ id: 'sheet', kind: 'sheet', x, y, w, h, label: '' });
    const row = 24 * room.text;
    const fits = Math.max(1, Math.floor((h - 20) / row));
    const played = f.log.flatMap((e) => e.events).filter((e) => e.type === 'moved').map((e) => String(e.san));
    const rows = Math.ceil(played.length / 2);
    const ink = '#2f2419';
    for (let k = Math.max(0, rows - fits), line = 0; k < rows; k++, line++) {
      const ly = y + 10 + row * (line + 0.5);
      labels.push({ id: `no:${k}`, x: x + 36, y: ly, text: `${k + 1}`, size: 14, align: 'end', colour: '#75624a' });
      for (const j of [0, 1]) {
        const san = played[k * 2 + j];
        if (san) labels.push({ id: `san:${k * 2 + j}`, x: x + 50 + j * 82, y: ly, text: san, size: 16, align: 'start', colour: ink, look: k * 2 + j === played.length - 1 ? 'strong' : 'plain', fit: 78 });
      }
    }
  }

  let confirmLabel: string | undefined;
  if (p?.kind === 'move') {
    const legal = board.legal();
    const ply = legal.find((m) => from(m) === numberOf(p.from) && to(m) === numberOf(p.to) && (p.becomes === undefined || KINDS[(m >> 14) & 7] === p.becomes));
    confirmLabel = ply === undefined ? undefined : `Play ${board.written(ply, legal)}`;
  } else if (p) confirmLabel = p.kind === 'resign' ? 'Resign' : DRAWS[p.kind].confirm;

  return {
    width: b.width, height: b.height, board: b, turned,
    status: status(f, v, walk),
    confirmLabel,
    items: [...sheet, ...marks, ...seats, ...pieces, ...trays, ...squares, ...tags, ...choices],
    labels,
    figures,
    aim: small,
  };
}
