// Crokinole's semantic presentation model: the board turned so that your own quarter is nearest you, every disc of the round wherever it lies,
// and the players. Both renderers (through art.ts), the mirror and the flicking layer (aim.tsx) read it.
import { SEAT_SHAPES, type Frame, type Json, type ToGame } from '@boardgamecommons/core';
import { formatSeat, type FigureSpot, type Item, type Label, type Scene, type Shown, type ShownStep, type Track } from '@boardgamecommons/presentation';
import { facing, freeNear, pointsOf, REACH, resolve, SHOTS, sideOf, startSpot, tidy, TEAMS, turnOf, WIDEST, worth, type Disc, type Flick, type Result, type State, type Table } from '../src/index.ts';
import { FRAME, recorder, type Film } from '#physics';
import { DISC, rotate, TICKS, type Hit, type Spot } from '../src/physics.ts';

/** How the disc about to go is aimed. `power` is 0 until the player has aimed at all. */
export type Aim = Omit<Flick, 'kind'> & { seq: number; raised?: boolean };

export type Thing =
  | (Item & { kind: 'disc'; raised?: boolean; owner: number; lies: 'pile' | 'line' | 'board' | 'hole' | 'aside' | 'ditch'; mark: 'ready' | 'last' | null })
  | (Item & { kind: 'seat'; owner: number; active: boolean })
  | (Item & { kind: 'hole' });

/** Where the board lies in the scene. */
export interface Board { x: number; y: number; /** Scene units in a thousandth of an inch. */ k: number; /** How far it is turned, in hundredths of a degree. */ face: number }
export type CrokinoleScene = Scene<Thing> & {
  board: Board;
  narrow: boolean;
  /** The player may flick now: what the flicking layer needs. */
  aiming: { aim: Aim; discs: Disc[]; face: number; side: number } | null;
  /** The last flick is on its way: what it hits, and when. */
  launch?: (track: Track) => void;
  skip?: () => void;
  sliding: { key: number; hits: Hit[]; offset?: number } | null;
  /** Where the strength rail lies. */
  rail: { x: number; y: number; w: number; h: number };
};

/** The rim's outside, in thousandths of an inch. */
export const RIM = 15_300;
/** A flick nobody has aimed yet: straight, and too hard to stop in the hole. */
const STRONG = 40;

/** A place on the board, in the scene. */
export const placeOf = (b: Board, p: Spot): Spot => {
  const { x, y } = rotate(p, -b.face);
  return { x: b.x + x * b.k, y: b.y + y * b.k };
};
/** And back. */
export const spotAt = (b: Board, p: Spot): Spot => rotate({ x: Math.round((p.x - b.x) / b.k), y: Math.round((p.y - b.y) / b.k) }, b.face);

/** A flick as everyone sees it: its result, and the way each disc went, on the board. */
interface Slide { film: Film; result: Result; after: Table; ways: Map<string, [ms: number, x: number, y: number][]>; ms: number }
const slides = new WeakMap<object, Slide>();
/** Works out the last flick again from the table it was played on. The rules put every disc in the same place here as on the host. */
export function slideOf(v: State): Slide | null {
  if (!v.last) return null;
  const known = slides.get(v.last);
  if (known) return known;
  const { shot, before } = v.last;
  const face = facing(v, shot.seat);
  const ids = [...before.discs.map((d) => d.id), shot.id];
  const start = startSpot(shot.from, face);
  const ways: Slide['ways'] = new Map([[shot.id, [[0, start.x, start.y]]]]);
  const ms = (tick: number) => (tick / TICKS) * 1000;
  const { frames, watch } = recorder();
  const result = resolve(before.discs, shot, face, watch);
  const film: Film = {
    frames, ticks: result.slid.ticks,
    sounds: result.slid.hits.map(h => ({
      tick: h.at, kind: h.kind === 'ditch' ? 'rail' : h.kind === 'hole' ? 'hole20' : h.kind,
      impulse: h.hard, x: h.x, y: h.y,
    })),
  };
  frames.forEach((row, n) => {
    for (const { id: i, x, y } of row) {
      let way = ways.get(ids[i]);
      if (!way) ways.set(ids[i], (way = [[ms(n * FRAME), before.discs[i].x, before.discs[i].y]]));
      way.push([ms(Math.min((n + 1) * FRAME, film.ticks)), x, y]);
    }
  });
  // Leave the last impact one frame to sound before the slide timers are cleared.
  const duration = Math.max(ms(film.ticks), ms((film.sounds.at(-1)?.tick ?? 0) + FRAME));
  const slide = { film, result, after: tidy(before, result, face), ways, ms: duration };
  slides.set(v.last, slide);
  return slide;
}
export const hitsOf = (v: State): Hit[] => slideOf(v)?.result.slid.hits ?? [];

/** How a move is shown: another player's disc is put on the line, it slides, a finished round lies there to be counted, and then the discs that
 * no longer count are taken off. */
export function steps(next: ToGame, prev: ToGame): ShownStep[] {
  const v = next.frame.view as unknown as State;
  const slide = slideOf(v);
  if (!slide) return [];
  return [
    ...(v.last!.shot.seat === next.frame.seat ? [] : [{ name: 'place', ms: 480 }]),
    { name: 'slide', ms: slide.ms },
    { name: 'still', ms: slide.result.sunk.length ? 480 : 260 },
    ...(v.done.length > (prev.frame.view as unknown as State).done.length ? [{ name: 'count', ms: 2200 }] : []),
  ];
}

const RINGS: Record<number, string> = { 15: 'in the 15 ring', 10: 'in the 10 ring', 5: 'in the 5 ring', 0: 'on the outer line' };
export const sideName = (v: State, side: number) => ['Dark', 'Light', 'Blue'][side] ?? TEAMS[side];

/** The aim a player has made on this turn, or none yet. */
export function aimOf(f: Frame, local: string | null): Aim {
  const v = f.view as unknown as State;
  const was = local?.startsWith('{') ? (JSON.parse(local) as Aim) : null;
  if (was?.seq === f.seq) return was;
  return { seq: f.seq, from: f.seat === null ? 0 : (freeNear(v.discs, facing(v, f.seat)) ?? 0), angle: 0, power: 0 };
}

interface Corner { plate: { x: number; y: number; w: number; h: number }; feet: { x: number; y: number; size: number }; pile: Spot & { rows: number; dx: number }; aside: Spot & { dx: number } }
/** Where each player's things lie. Place 0 is yours, then round the board clockwise: left, across, right. */
function corners(narrow: boolean, rivals: number): Corner[] {
  if (!narrow) {
    const at = (x: number, y: number, right: boolean): Corner => ({
      plate: { x, y, w: 214, h: 92 },
      feet: { x: right ? x + 66 : x + 148, y: y - 4, size: 124 },
      pile: { x: right ? x + 152 : x + 16, y: y - 26, rows: 6, dx: 32 },
      aside: { x: x + 16, y: y + 114, dx: 20 },
    });
    return [at(24, 548, false), at(24, 160, false), at(962, 160, true), at(962, 548, true)];
  }
  const you: Corner = { plate: { x: 10, y: 608, w: 188, h: 70 }, feet: { x: 236, y: 682, size: 72 }, pile: { x: 290, y: 636, rows: 1, dx: 9 }, aside: { x: 290, y: 666, dx: 9 } };
  if (rivals === 1) {
    const rival: Corner = { plate: { x: 222, y: 20, w: 188, h: 70 }, feet: { x: 184, y: 96, size: 76 }, pile: { x: 18, y: 40, rows: 1, dx: 9 }, aside: { x: 18, y: 72, dx: 9 } };
    return [you, rival, rival, rival];
  }
  const w = 412 / rivals - 6;
  const small = (n: number): Corner => {
    const x = 7 + n * (w + 6);
    return { plate: { x, y: 8, w, h: 52 }, feet: { x: x + w - 26, y: 114, size: 50 }, pile: { x: x + 10, y: 74, rows: 1, dx: 6 }, aside: { x: x + 10, y: 96, dx: 9 } };
  };
  return [you, small(0), small(1), small(2)];
}

export function model({ frame: f }: ToGame, narrow = false, local: string | null = null, shown?: Shown): CrokinoleScene {
  const step = shown?.step ?? null;
  const v = f.view as unknown as State;
  const n = v.seats.length;
  const me = f.seat ?? v.seats[0];
  const [width, height] = narrow ? [420, 690] : [1200, 700];
  const face = facing(v, me);
  const board: Board = narrow ? { x: 210, y: 324, k: 206 / RIM, face } : { x: 600, y: 350, k: 342 / RIM, face };
  const size = 2 * DISC * board.k;

  // The table as it stands at this step: before the flick, once the discs lie still, or as the rules left it.
  const slide = step ? slideOf(v) : null;
  const counting = step === 'count';
  const table: Table = !slide ? v : counting ? slide.after : v.last!.before;
  const shot = slide ? v.last!.shot : null;
  const ended = slide !== null && (v.taken === 0 || v.taken === SHOTS);
  const rounds = v.done.length - (ended ? 1 : 0);
  const taken = slide ? Number(shot!.id.slice(5)) + 1 : v.taken;
  const match = ended ? v.match.map((m, i) => m - won(v.done.at(-1)!.points, i)) : v.match;
  const seatOf = (i: number) => v.seats[(rounds + i) % n];

  const yours = !step && f.seat !== null && !f.outcome && f.activeSeats.includes(f.seat);
  const room = yours && freeNear(v.discs, face) !== null;
  const aim = aimOf(f, local);
  const aimed = room && aim.power > 0;
  const mine = f.seat === null ? 0 : sideOf(v, f.seat);
  const places = corners(narrow, n - 1);
  /** Quarter turns round the board from you. */
  const round = (seat: string) => ((facing(v, seat) - face + 36000) % 36000) / 9000;
  const order = [...v.seats].sort((a, b) => round(a) - round(b));
  const cornerOf = (seat: string) => places[narrow ? order.indexOf(seat) : round(seat)];

  const things: Thing[] = [];
  const disc = (id: string, owner: number, lies: (Thing & { kind: 'disc' })['lies'], at: Spot, more: Partial<Item> & { raised?: boolean; mark?: 'ready' | 'last' | null } = {}) =>
    things.push({ id, kind: 'disc' as const, x: at.x - size / 2, y: at.y - size / 2, w: size, h: size, label: '', stuff: 'stone', raise: 0, mark: null, owner, lies, ...more } as Thing);

  const hole = placeOf(board, { x: 0, y: 0 });
  const wide = 2 * 688 * board.k;
  const choose = (to: Aim): string => JSON.stringify(to);
  things.push({ id: 'hole', kind: 'hole', x: hole.x - wide / 2, y: hole.y - wide / 2, w: wide, h: wide, label: room ? 'Aim at the hole' : 'The hole', raise: 0, ...(room ? { select: choose({ ...aim, angle: angleTo(aim.from, face, { x: 0, y: 0 }), power: aim.power || STRONG }) } : {}) });

  for (const d of table.ditch) disc(d.id, d.side, 'ditch', placeOf(board, d));

  const name = (seat: string) => formatSeat(f, seat);
  const whose = (d: Disc) => (d.side === mine && f.seat !== null ? 'your' : `${sideName(v, d.side).toLowerCase()}`);
  const track = (id: string): Track | undefined => {
    const way = step === 'slide' ? slide?.ways.get(id) : undefined;
    return way && { key: `${f.seq}:${id}`, at: way.map(([ms, x, y]) => { const p = placeOf(board, { x, y }); return [ms, p.x, p.y]; }) };
  };
  const moving = step === 'slide' || step === 'still';
  const sunk = (id: string) => step === 'still' && rest.get(id)?.fate === 'hole';
  const rest = new Map(slide?.result.all.map((d, i) => [d.id, { ...d, ...slide.result.slid.spots[i], fate: slide.result.slid.fate[i] }]));
  for (const d of table.discs) {
    const to = moving ? rest.get(d.id)! : null;
    const target = room && d.side !== mine;
    disc(d.id, d.side, sunk(d.id) ? 'hole' : 'board', sunk(d.id) ? hole : placeOf(board, to ?? d), {
      track: track(d.id),
      label: `${target ? 'Aim at ' : ''}${target ? 'the ' : ''}${whose(d)} disc ${RINGS[worth(d)]}`,
      ...(target ? { select: choose({ ...aim, angle: angleTo(aim.from, face, d), power: aim.power || STRONG }) } : {}),
      mark: !step && v.last?.shot.id === d.id ? 'last' : null,
    });
  }

  // The disc being flicked: on its line, or on its way.
  if (shot && !counting) {
    const to = rest.get(shot.id)!;
    disc(shot.id, shot.side, sunk(shot.id) ? 'hole' : moving ? 'board' : 'line', sunk(shot.id) ? hole : placeOf(board, moving ? to : startSpot(shot.from, facing(v, shot.seat))), { track: track(shot.id) });
  } else if (room) {
    const move: Json = { kind: 'flick', from: aim.from, angle: aim.angle, power: aim.power };
    disc(`disc:${v.taken}`, mine, 'line', placeOf(board, startSpot(aim.from, face)), {
      label: aimed ? 'Flick your disc' : 'Take aim with your disc',
      mark: 'ready', raised: aim.raised,
      ...(aimed ? { move } : { select: choose({ ...aim, power: STRONG }) }),
    });
  }

  const labels: Label[] = [];
  const figures: FigureSpot[] = [];
  const points = pointsOf(table);
  const active = step ? (shot ? shot.seat : null) : f.outcome ? null : turnOf(v);
  for (const seat of v.seats) {
    const side = sideOf(v, seat);
    const { plate, feet, pile, aside } = cornerOf(seat);
    // Discs still to be flicked, in stacks. The next one to go is on top.
    const left = Array.from({ length: SHOTS }, (_, i) => i).filter((i) => i >= taken + (room ? 1 : 0) && !(shot && i < taken) && seatOf(i) === seat);
    left.reverse().forEach((i, k) => {
      const [col, row] = [Math.floor(k / pile.rows), k % pile.rows];
      disc(`disc:${i}`, side, 'pile', { x: pile.x + col * pile.dx, y: pile.y - row * size * 0.24 });
    });
    // Twenties are set aside where everyone can count them. A pair shares one row.
    if (v.seats.findIndex((s) => sideOf(v, s) === side) === v.seats.indexOf(seat)) table.twenties[side].forEach((id, k) => disc(id, side, 'aside', { x: aside.x + k * aside.dx, y: aside.y }));
    figures.push({ seat, ...feet, tone: ['#4a3a31', '#e3d4b4', '#4f86c6'][side] });
    const small = plate.h < 60;
    things.push({
      id: `seat:${v.seats.indexOf(seat)}`, kind: 'seat', ...plate, owner: side, active: seat === active, raise: 0,
      label: `${SEAT_SHAPES[v.seats.indexOf(seat)]} ${name(seat)}: ${sideName(v, side)}, ${points[side]} this round, ${table.twenties[side].length} twenties, ${match[side]} in the match`,
      ...(yours && !room && seat === me ? { label: 'Pass: there is no room on your line', tag: 'Pass', move: { kind: 'pass' }, moveIndex: 0 } : {}),
    });
    const tx = plate.x + (small ? 34 : narrow ? 46 : 58);
    const top = plate.y + plate.h * (small ? 0.3 : 0.34);
    labels.push(
      { id: `name:${seat}`, x: small ? plate.x + 8 : tx, y: top, text: name(seat), size: small ? 13 : narrow ? 15 : 20, align: 'start', look: 'strong', fit: small ? plate.w - 14 : plate.x + plate.w - tx - (narrow ? 44 : 58) },
      { id: `match:${seat}`, x: tx, y: plate.y + plate.h * 0.72, text: `Match ${match[side]}`, size: small ? 12 : narrow ? 13 : 16, align: 'start' },
      { id: `points:${seat}`, x: plate.x + plate.w - (small ? 8 : 14), y: small ? plate.y + plate.h * 0.72 : top, text: String(points[side]), size: small ? 18 : narrow ? 25 : 34, align: 'end', look: 'strong' },
    );
  }

  const rail = narrow ? { x: 128, y: 544, w: 164, h: 44 } : { x: 246, y: 632, w: 158, h: 52 };
  const badge = v.rounds > 1 ? `Round ${Math.min(rounds + 1, v.rounds)} of ${v.rounds}` : undefined;
  return {
    width, height, board, narrow, badge,
    // Small discs need no room of their own: a finger pulls from anywhere, and a tap on the board aims at what it touches.
    minWidthFine: 0,
    status: status(f, v, step, { yours, room, aimed }),
    shownTo: step ? f.seq - 1 : f.seq,
    items: things,
    labels, figures,
    aiming: room ? { aim, discs: v.discs, face, side: mine } : null,
    sliding: step === 'slide' ? { key: f.seq, hits: hitsOf(v) } : null,
    rail,
  };
}

const won = (points: number[], side: number) => {
  const most = Math.max(...points);
  return points[side] < most ? 0 : points.filter((p) => p === most).length > 1 ? 1 : 2;
};

function status(f: Frame, v: State, step: string | null, { yours, room, aimed }: { yours: boolean; room: boolean; aimed: boolean }): string {
  const you = (seat: string) => seat === f.seat;
  if (step === 'count') {
    const { points } = v.done.at(-1)!;
    const best = points.flatMap((p, i) => (p === Math.max(...points) ? [sideName(v, i)] : []));
    return `Round ${v.done.length}: ${best.length > 1 ? 'level' : `${best[0]} wins it`}, ${points.join(' to ')}.`;
  }
  if (step) return you(v.last!.shot.seat) ? 'Your disc slides…' : `${formatSeat(f, v.last!.shot.seat)} flicks…`;
  if (f.outcome) return f.outcome.winners.length === v.seats.length ? 'Game over: a draw.' : `Game over: ${f.outcome.winners.map((s) => formatSeat(f, s)).join(' and ')} won.`;
  const missed = v.last?.fouled && v.taken > 0 ? (v.last.before.discs.some((d) => d.side !== v.last!.shot.side) ? 'No rival disc hit, so it comes off. ' : 'Short of the 15 line, so it comes off. ') : '';
  if (!yours) return `${missed}Waiting for ${formatSeat(f, turnOf(v))}…`;
  if (!room) return `${missed}No room on your line: pass.`;
  if (aimed) return 'Press your disc to flick it.';
  return `${missed}Your turn: ${v.discs.some((d) => d.side !== sideOf(v, f.seat!)) ? 'hit a rival disc.' : 'reach the 15 ring.'}`;
}

/** The angle that sends a disc from a place on the line through a point, to a tenth of a degree. */
export function angleTo(from: number, face: number, to: Spot): number {
  const at = rotate(startSpot(from, face), from - face);
  const p = rotate(to, from - face);
  const angle = (Math.atan2(p.x - at.x, at.y - p.y) * 18000) / Math.PI;
  return tenth(Math.max(-WIDEST, Math.min(WIDEST, angle)));
}
/** The sample flicks the rules list never fall on a tenth, so a player's own is never taken for one of them. */
export const tenth = (n: number) => Math.round(n / 10) * 10 + 0;
export const onLine = (n: number) => Math.max(-REACH, Math.min(REACH, tenth(n)));
