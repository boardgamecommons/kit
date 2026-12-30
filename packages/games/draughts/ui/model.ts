// Draughts' semantic presentation model: the dark squares, the men, those taken and the two players. Both renderers (through art.ts) and the
// mirror read it. Black and White each see their own side nearest.
import { SEAT_SHAPES, type Frame, type ToGame } from '@boardgamecommons/core';
import { formatSeat, inTray, squareBoard, steps, type FigureSpot, type Item, type Label, type Scene, type Shade, type SquareBoard, type SquareMark } from '@boardgamecommons/presentation';
import { BOARDS, cellsOf, plays, QUIET, sideOf, xy, type Rules, type Side } from '../src/board.ts';
import type { Move, View } from '../src/index.ts';

export type Mark = SquareMark | 'must';
export type Thing =
  /** A dark square. `man` is the side standing on it. */
  | (Item & { kind: 'square'; man: Side | 0 })
  | (Item & { kind: 'mark'; mark: Mark })
  | (Item & { kind: 'man'; dim?: boolean; shade: Shade; crowned: boolean; gone: boolean })
  | (Item & { kind: 'seat'; owner: Side; active: boolean });
export type DraughtsScene = Scene<Thing> & { n: number; board: SquareBoard; turned: boolean };

const NAMES = ['', 'black man', 'white man', 'black king', 'white king'];
const SHADES: Shade[] = ['black', 'white'];
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
/** From this many turns off, the table says that a draw is near. */
const NEAR = 20;

/** Turns until the game is a draw, both players' counted. */
export const drawIn = (v: Pick<View, 'rules' | 'quiet' | 'few'>): number => Math.min(QUIET[v.rules as Rules] - v.quiet, v.few.limit ? v.few.limit - v.few.turns : Infinity);

function status(f: Frame, v: View, o: { held: boolean; chain: boolean; whole: boolean; take: number; piece: string }): string {
  if (f.outcome) return v.winner ? `Game over: ${formatSeat(f, v.winner)} won.` : 'Game over: a draw.';
  const yours = f.seat !== null && f.activeSeats.includes(f.seat);
  if (!yours) return `Waiting for ${formatSeat(f, v.toMove!)}…`;
  if (o.whole) return 'Your turn: confirm the move.';
  if (o.chain) return 'Your turn: keep jumping.';
  if (o.held) return 'Your turn: choose where it goes.';
  if (o.take) return v.rules === 'international' && o.take > 1 ? `Your turn: you have to take ${o.take}.` : 'Your turn: you have to take.';
  return `Your turn: move a ${f.seat === v.sides[0] ? 'black' : 'white'} ${o.piece}.`;
}

export function model({ frame: f, pending }: ToGame, narrow = false, local: string | null = null, extra?: unknown): DraughtsScene {
  const v = f.view as unknown as View;
  const rules = BOARDS[v.rules];
  const { n } = rules;
  const mine: Side = f.seat === v.sides[0] ? 1 : 2;
  const yours = f.seat !== null && f.activeSeats.includes(f.seat);
  const cells = cellsOf(v.board);
  const b = squareBoard({ n, narrow, on: 'squares', turned: mine === 1 });
  const box = (i: number) => b.box(...xy(n, i));
  const at = (place: string) => Number(place) - 1;

  // The rules list the same moves in the same order, and say what each one takes.
  const legal = yours ? plays(rules, cells, mine) : [];
  const step = steps<Move>({ frame: f, pending }, local, (m) => ({ path: m.path.map(String) }));
  const held = step.path.map(at);
  // A king may jump all the way round to where it stood. Its own square then still puts it down, and any stop on the way round plays the move.
  const home = held.length === 1 ? step.from : undefined;
  const goes = (place: string) => step.goes(place) && place !== home;
  const tapOn = (place: string) => (place === home ? { select: JSON.stringify({ seq: f.seq, path: [] }), selected: true } : step.tap(place));
  const under = (path: number[], play: { path: number[]; takes: number[] }) => path.every((i, k) => play.path[k] === i);
  const begun = held.length > 1 ? legal.find((p) => under(held, p)) : undefined;
  const jumped = begun ? begun.takes.slice(0, held.length - 1) : [];
  const take = legal[0]?.takes.length ? Math.max(...legal.map((p) => p.takes.length)) : 0;

  const marks: Thing[] = [];
  const mark = (i: number, mark: Mark) => marks.push({ id: `mark:${mark}:${i + 1}`, kind: 'mark', ...box(i), label: '', mark });
  const lastMove = f.log.findLast((e) => e.events.some((ev) => ev.type === 'moved'))?.events.find((ev) => ev.type === 'moved');
  const last = ((lastMove?.path as number[] | undefined) ?? []).map((i) => i - 1);
  // While a rival's chain is shown, its man is on its way and what it has still to jump is back on the board.
  const hop = Number(extra) || 0;
  const showing = hop > 0 && !step.from && hop < last.length - 1;
  if (last.length && !step.from) mark(last[0], 'from'), mark(showing ? last[hop] : last[last.length - 1], 'to');
  if (step.at) mark(at(step.at), 'held');
  for (const i of jumped) mark(i, 'take');

  const men: Thing[] = [];
  const put = (code: string, i: number, hand = false, fresh = false) =>
    men.push({
      id: `man:${code.toLowerCase()}`, kind: 'man', ...box(i), label: '', shade: SHADES['bw'.indexOf(code[0].toLowerCase())], crowned: code[0] < 'a' && !fresh, gone: false, stuff: 'wood',
      dim: yours && code[0].toLowerCase() === (mine === 1 ? 'w' : 'b') && !hand && !step.lifts(String(i + 1)), draggable: yours && (hand || step.lifts(String(i + 1))), onto: step.onto.filter(goes).map((p) => `square:${p}`), selected: hand, raise: 8,
    });
  const coming = showing ? (lastMove!.taken as number[]).map((i, k) => ({ i: i - 1, code: v.taken[v.taken.length - (lastMove!.taken as number[]).length + k] })).slice(hop) : [];
  v.board.forEach((code, i) => {
    if (!code) return;
    const hand = step.from === String(i + 1);
    const onWay = showing && i === last[last.length - 1];
    // It is crowned where it lands last, not on the way.
    put(code, hand ? at(step.at!) : onWay ? last[hop] : i, hand, onWay && Boolean(lastMove!.crowned));
  });
  for (const { i, code } of coming) put(code, i);
  // Men further down the table lie in front, and the one in hand over all.
  men.sort((p, q) => Number(p.selected) - Number(q.selected) || p.y - q.y);

  const squares: Thing[] = Array.from(cells, (_, i) => {
    const place = String(i + 1);
    const tap = tapOn(place);
    const open = goes(place) && !tap.selected;
    const lifts = step.lifts(place);
    const here = step.at === undefined ? cells[i] : at(step.at) === i ? cells[at(step.from!)] : step.from === place ? 0 : cells[i];
    if (open) mark(i, 'go');
    else if (take && !step.from && lifts) mark(i, 'must');
    // What going there takes in all, from the first jump on.
    const way = open ? legal.filter((p) => under(tap.move ? (tap.move as Move).path.map((k) => k - 1) : (JSON.parse(tap.select!) as { path: string[] }).path.map(at), p)) : [];
    const takes = way.length ? way.reduce((a, p) => (p.takes.length > a.takes.length ? p : a)).takes : [];
    const says = open ? (takes.length ? `, take ${takes.length}` : ', move here') : lifts && !step.from ? (take ? ', has to take' : ', can move') : '';
    return {
      id: `square:${place}`, kind: 'square', ...box(i), label: `${place}, ${here ? NAMES[here] : 'empty'}${says}`, short: place, raise: 0, data: { square: place },
      dropTarget: goes(place), rest: box(i), brings: here && yours && (lifts || step.at === place) ? men.find((m) => m.selected ? step.at === place : m.id === `man:${v.board[i]?.toLowerCase()}`)?.id : undefined,
      about: here ? (here > 2 ? (rules.flying ? 'A king goes any distance along a diagonal.' : 'A king goes one square, forwards or backwards.') : 'Men go forwards along the diagonals, and jump to take.') : 'Men stand on the dark squares only.',
      preview: takes.length ? { light: [...takes, i].map((k) => `square:${k + 1}`), value: `×${takes.length}` } : undefined,
      // Anywhere else is a move the rules refuse, in their own words.
      ...(tap.select !== undefined || tap.move ? tap : { move: { path: step.from && step.from !== place ? [...step.path.slice(0, step.whole ? 1 : undefined).map(Number), i + 1] : [i + 1] } }),
      man: here ? sideOf(here) : 0,
    };
  });

  const labels: Label[] = [];
  const figures: FigureSpot[] = [];
  const trays: Thing[] = [];
  const hidden = coming.length;
  const taken = hidden ? v.taken.slice(0, -hidden) : v.taken;
  const seats: Thing[] = f.seats.map((seat, k) => {
    const side: Side = seat === v.sides[0] ? 1 : 2;
    const where = side === mine ? 'you' : 'rival';
    const { feet, ...plate } = b.plates[where];
    figures.push({ seat, ...feet, tone: side === 1 ? '#3b4048' : '#d9d2c2' });
    const name = formatSeat(f, seat);
    const own = Array.from(cells).filter((c) => c && sideOf(c) === side);
    const still = coming.filter((c) => c.code[0].toLowerCase() === 'bw'[side - 1]);
    const left = own.length + still.length;
    const kings = own.filter((c) => c > 2).length + still.filter((c) => c.code[0] < 'a').length - Number(showing && Boolean(lastMove!.crowned) && lastMove!.seat === seat);
    const prey = taken.filter((code) => code[0].toLowerCase() !== 'bw'[side - 1]);
    inTray(b.trays[where], prey.length, narrow ? 34 : n === 8 ? 52 : 44).forEach((spot, j) => {
      const code = prey[j];
      trays.push({ id: `man:${code.toLowerCase()}`, kind: 'man', ...spot, label: '', shade: SHADES[2 - side], crowned: code[0] < 'a', gone: true, stuff: 'wood' });
    });
    const tx = plate.x + (narrow ? 50 : 72);
    labels.push(
      { id: `name:${k}`, x: tx, y: plate.y + plate.h / 2, text: name, size: narrow ? 15 : 21, align: 'start', look: 'strong', fit: plate.w - (tx - plate.x) - (narrow ? 44 : 56) },
      { id: `count:${k}`, x: plate.x + plate.w - 14, y: plate.y + plate.h / 2, text: String(left), size: narrow ? 24 : 32, align: 'end', look: 'strong' },
    );
    return { id: `seat:${seat}`, kind: 'seat', ...plate, owner: side, active: f.activeSeats.includes(seat), label: `${SEAT_SHAPES[k]} ${name}: ${side === 1 ? 'Black' : 'White'}, ${plural(left, 'man', 'men')} left${kings ? `, ${plural(kings, 'is a king', 'are kings')}` : ''}, took ${prey.length}` };
  });

  const left = drawIn(v);
  return {
    width: b.width,
    height: b.height,
    status: status(f, v, { held: step.from !== undefined, chain: held.length > 1, whole: step.whole, take, piece: Array.from(cells).includes(mine) ? 'man' : 'king' }),
    // A position can't come back in fewer than four turns.
    badge: f.outcome ? undefined : v.seen > 1 && left > 4 ? 'Position seen twice' : left <= NEAR ? `Draw in ${plural(left, 'turn', 'turns')}` : undefined,
    confirmLabel: step.whole ? (jumped.length || begun?.takes.length ? `Take ${begun!.takes.length}` : `Move to ${step.at}`) : undefined,
    items: [...marks, ...seats, ...trays, ...men, ...squares],
    labels,
    figures,
    aim: true,
    n,
    board: b,
    turned: mine === 1,
  };
}
