// Backgammon's semantic presentation model: the points, the checkers, both players' dice, the cube and the trays. Both renderers (through
// art.ts) and the mirror read it. A player moves checkers one by one, by tap or by hand (turn.ts), and confirms the whole turn once.
import { SEAT_SHAPES, type Frame, type Json, type ToGame } from '@boardgamecommons/core';
import { formatSeat, indexOf, type FigureSpot, type Item, type Label, type Scene } from '@boardgamecommons/presentation';
import { BAR, notation, numbers, OFF, pips, stepsOf, type Step } from '../src/board.ts';
import type { Move, State } from '../src/index.ts';
import { position, walk, type Side } from '../src/men.ts';
import { AS_THEY_ARE, type Shown } from './checkers.ts';
import { layout, type Layout, type Who } from './layout.ts';
import { turnOf, type Turn } from './turn.ts';

export type Thing =
  /** A point, the bar or a tray. It lies over its checkers, so it paints only what can be done there. `spot` is where a checker would land. */
  | (Item & { kind: 'point'; men: number; owner: Side | null; spot: { x: number; y: number; w: number; h: number; slab: boolean } | null })
  | (Item & { kind: 'man'; owner: Side; last: boolean; open: boolean })
  /** A checker taken off, lying on its edge in the tray. */
  | (Item & { kind: 'slab'; owner: Side; upright: boolean })
  | (Item & { kind: 'die'; owner: Side; spent: boolean; can: boolean })
  | (Item & { kind: 'cube'; value: number; can: boolean })
  | (Item & { kind: 'tag' })
  /** Anywhere on the board, for dice and the cube to be let go on. */
  | (Item & { kind: 'felt' })
  | (Item & { kind: 'seat'; owner: Side; active: boolean });
export type BackgammonScene = Scene<Thing> & { layout: Layout };

export const NAMES = ['White', 'Red'];
const WORDS = ['', 'one', 'two', 'three', 'four'];
const other = (side: Side): Side => (side ? 0 : 1);

const spoken = (left: number[]): string => (left.length > 1 && left.every((n) => n === left[0]) ? `${WORDS[left.length]} ${left[0]}s` : left.join(' and '));
/** A player's turn as it is written, with hits left out: the table shows them. */
const written = (steps: readonly Step[]) => notation(steps.map(([from, to]) => ({ from, to })));

/** What the board alone doesn't show: a roll that moved nothing. */
const stuck = (f: Frame, s: State): string =>
  s.passed.map(({ seat, dice }) => `${seat === f.seat ? 'You' : formatSeat(f, seat)} rolled ${dice.join(' and ')} and couldn’t move. `).join('');

function status(f: Frame, s: State, turn: Turn | null, waiting: Move | null): string {
  const name = (side: Side) => formatSeat(f, s.seats[side]);
  if (s.phase === 'over') return `Game over: ${name(s.last!.side)} won.`;
  if (s.phase === 'between') {
    const { side, points } = s.last!;
    const won = `${s.seats[side] === f.seat ? 'You' : name(side)} won ${points} point${points > 1 ? 's' : ''}.`;
    return f.seat !== null && !f.activeSeats.includes(f.seat) ? `${won} Waiting for ${formatSeat(f, f.activeSeats[0])}…` : won;
  }
  const yours = f.seat !== null && f.activeSeats.includes(f.seat);
  if (!yours) return `${stuck(f, s)}Waiting for ${formatSeat(f, f.activeSeats[0])}…`;
  if (s.phase === 'answer') return `${name(s.turn)} doubles to ${s.cube!.value * 2}: take it, or drop and lose ${s.cube!.value}.`;
  if (s.phase === 'roll') return `${stuck(f, s)}Your turn: roll, or double.`;
  if (!turn!.steps.length && s.half) return `${stuck(f, s)}Your turn: play ${s.half === 1 ? `four ${turn!.left[0]}s, two at a time` : `the other two ${turn!.left[0]}s`}.`;
  if (!turn!.steps.length) return `${stuck(f, s)}Your turn: play ${spoken(turn!.left)}.`;
  return turn!.more ? `Your turn: ${spoken(turn!.left)} left to play.` : `Your turn: ${written(waiting?.kind === 'play' ? stepsOf(waiting.steps) : turn!.steps)}.`;
}

export function model({ frame: f, pending }: ToGame, narrow = false, local: string | null = null, extra?: unknown): BackgammonScene {
  const s = f.view as unknown as State;
  const waiting = pending as Move | null;
  const shown = (extra as Shown | undefined) ?? AS_THEY_ARE;
  const l = layout(narrow);
  /** The side whose home is nearest. */
  const me: Side = f.seat === s.seats[1] ? 1 : 0;
  const who = (side: Side): Who => (side === me ? 'you' : 'rival');
  const yours = f.seat !== null && f.activeSeats.includes(f.seat);
  const turn = yours && s.phase === 'move' ? turnOf({ frame: f, pending }, me, local) : null;
  const men = turn ? walk(s.men, me, turn.steps) : s.men;
  const board = position(men, me);
  /** A point's name is the same on both players' screens: White's own count. */
  const id = (point: number) => (point === BAR ? `bar:${me}` : point === OFF ? `tray:${me}` : `point:${me ? 25 - point : point}`);
  const say = (point: number) => (point === BAR ? 'Bar' : point === OFF ? 'Off' : `Point ${point}`);

  // Where the last turn's checkers came to rest.
  const lastTurn = [...f.log].reverse().find((e) => e.events.some((ev) => ev.type === 'moved' || ev.type === 'opened'))?.events.find((ev) => ev.type === 'moved');
  const lastSide = lastTurn ? (s.seats.indexOf(String(lastTurn.seat)) as Side) : null;
  const landed = new Map<number, number>();
  for (const { from, to } of (lastTurn?.steps ?? []) as unknown as { from: number; to: number }[]) {
    if (landed.get(from)) landed.set(from, landed.get(from)! - 1);
    landed.set(to, (landed.get(to) ?? 0) + 1);
  }

  const labels: Label[] = [];
  const checkers: Thing[] = [];
  for (const side of [other(me), me])
    men[side].forEach((ids, at) => ids.forEach((n, k) => {
      const box = l.slot(who(side), at, k, ids.length);
      const top = k === ids.length - 1;
      const piece = `man:${side}:${shown[side][n]}`;
      const held = Boolean(turn && side === me && top && turn.sources.has(at));
      if (at === OFF) return void checkers.push({ id: piece, kind: 'slab', ...box, label: '', owner: side, upright: narrow, raise: 0, draggable: held });
      const chosen = held && turn!.from === at;
      checkers.push({
        id: piece, kind: 'man', ...box, label: '', owner: side, selected: chosen, raise: chosen ? 8 : 0, stuff: 'stone', draggable: held, open: held && turn!.open.has(at),
        last: side === lastSide && !(turn?.steps.length) && s.phase !== 'between' && k >= ids.length - (landed.get(at) ?? 0),
      });
      // Past five, checkers lie on each other, so the top one carries the count.
      if (top && ids.length > 5) labels.push({ id: `count:${side}:${at}`, x: box.x + box.w / 2, y: box.y + box.h / 2 - (chosen ? 8 : 0), text: String(ids.length), size: narrow ? 16 : 22, look: 'strong', colour: side ? '#fff3e6' : '#241a14' });
    }));

  const points: Thing[] = [];
  const place = (at: number) => {
    const own = men[me][at].length;
    const there = at === BAR || at === OFF ? 0 : men[other(me)][25 - at].length;
    const go = turn?.places.get(at);
    /** The checker in hand goes down where it was, with the turn already finished. */
    const again = turn?.from === at ? turn.done : undefined;
    const select = go?.select ?? turn?.sources.get(at);
    const spot = go ? { ...l.slot('you', at, own, own + 1), slab: at === OFF } : null;
    const top = men[me][at].at(-1);
    const count = own || there;
    const does = go ? (go.back ? ', put back' : go.hits ? ', land here and hit' : at === OFF ? ', take off' : ', land here') : turn?.from === at ? ', chosen' : turn?.open.has(at) ? ', can move' : select ? ', can go back' : '';
    // The bar and the tray only matter while there is something to do at them, or something in them.
    const quiet = (at === BAR || at === OFF) && !select;
    points.push({
      id: id(at), kind: 'point', ...l.box(at), men: count, owner: own ? me : there ? other(me) : null,
      label: `${say(at)}, ${count ? `${count} ${NAMES[own ? me : other(me)]}` : 'empty'}${does}`,
      select, move: go ? go.move : again !== undefined ? f.legalMoves[again] : select || quiet || f.seat === null || s.phase === 'over' || s.phase === 'between' ? undefined : turn ? turn.refused(at) : { kind: 'play', steps: `${at}/${Math.max(0, at - 1)}` },
      moveIndex: go?.moveIndex ?? again,
      // The last checker down is the chosen move, so a second Enter there confirms the turn.
      selected: turn?.from === at || (waiting !== null && turn?.steps.at(-1)?.[1] === at), raise: 0, short: say(at),
      brings: turn?.sources.has(at) && top !== undefined ? `man:${me}:${shown[me][top]}` : undefined,
      lifts: turn?.from === at ? local ?? undefined : turn?.sources.get(at),
      dropTarget: go !== undefined, rest: spot ? { x: spot.x, y: spot.y, w: spot.w, h: spot.h } : undefined,
      data: { point: String(at) }, spot,
    });
  };
  for (let at = 24; at > 0; at--) place(at);
  place(BAR);
  place(OFF);
  // Theirs are only looked at, and their plate says what lies there.
  for (const [at, name] of [[BAR, 'bar'], [OFF, 'tray']] as const) {
    const men = s.men[other(me)][at].length;
    points.push({ id: `${name}:${other(me)}`, kind: 'point', ...l.box(at, 'rival'), men, owner: men ? other(me) : null, label: '', spot: null });
  }

  const gear: Thing[] = [];
  for (const side of [other(me), me]) {
    const mover = side === s.turn && (s.phase === 'move' || s.phase === 'roll');
    const values = numbers(s.dice[side].map((d) => d.value));
    const rolling = s.phase === 'roll' && mover;
    // A double lies as four dice, one for each time it is played. Dice from before the last turn are put away.
    const faces = rolling ? [0, 0] : values[0] ? values : [];
    /** Played in the first half of this turn, and confirmed. */
    const gone = mover && s.half === 2 ? 2 : 0;
    const used = side === me && turn ? [...turn.used] : [];
    if (s.phase === 'answer' || s.phase === 'between' || s.phase === 'over') continue;
    faces.forEach((face, k) => {
      const at = side === me && turn && k >= gone ? used.indexOf(face) : -1;
      if (at >= 0) used[at] = 0;
      const roll: Json = { kind: 'roll' };
      const can = rolling && side === me && yours;
      gear.push({
        id: `die:${side}:${k}`, kind: 'die', ...l.die(who(side), k, faces.length), owner: side, face, rolled: s.dice[side][k % 2].rolls, tilt: [-5, 7, 4, -8][k],
        label: can ? (k ? 'Second die, roll both' : 'Dice, roll both') : `${NAMES[side]} rolled ${face}${at >= 0 ? ', played, take it back' : k < gone ? ', played' : ''}`,
        spent: !mover || at >= 0 || k < gone, can, select: at >= 0 ? turn!.before(at) : undefined,
        ...(can ? { move: roll, moveIndex: indexOf(f.legalMoves, roll), selected: waiting?.kind === 'roll', draggable: true, onto: ['felt'], raise: 5 } : {}),
        data: { die: String(k), face: String(face) },
      });
    });
  }
  if (s.cube) {
    const double: Json = { kind: 'double' };
    const can = yours && s.phase === 'roll';
    const offered = s.phase === 'answer';
    const value = offered ? s.cube.value * 2 : s.cube.value;
    gear.push({
      // An offered cube lies in the middle, already turned to what it would be worth.
      id: 'cube', kind: 'cube', ...l.cube(offered || s.cube.owner === null ? null : who(s.cube.owner)), value, can,
      label: `Doubling cube at ${value}${can ? `, double to ${value * 2}` : offered ? ', offered' : s.cube.owner === null ? ', in the middle' : `, ${NAMES[s.cube.owner]} may double`}`,
      ...(can ? { move: double, moveIndex: indexOf(f.legalMoves, double), selected: waiting?.kind === 'double', draggable: true, onto: ['felt'], raise: 6 } : {}),
    });
  }
  if (yours && s.phase === 'roll') gear.push({ id: 'felt', kind: 'felt', unseen: true, ...l.board, label: '', dropTarget: true });
  const tag = (at: number, kind: 'take' | 'drop' | 'next', text: string) => {
    const box = l.tags[at];
    const move: Json = { kind };
    const selected = waiting?.kind === kind;
    gear.push({ id: `tag:${kind}`, kind: 'tag', ...box, label: text, move, moveIndex: indexOf(f.legalMoves, move), selected, raise: 4 });
    labels.push({ id: `tag:${kind}`, x: box.x + box.w / 2, y: box.y + box.h / 2 - (selected ? 4 : 0), text, size: narrow ? 17 : 22, look: 'strong', colour: '#2a1c10', fit: box.w - 10 });
  };
  if (yours && s.phase === 'answer') (tag(0, 'take', 'Take'), tag(1, 'drop', 'Drop'));
  if (yours && s.phase === 'between') tag(0, 'next', 'Next game');

  const figures: FigureSpot[] = [];
  const seats = ([0, 1] as const).map((side): Thing => {
    const seat = s.seats[side];
    const plate = l.plate[who(side)];
    figures.push({ seat, ...l.feet[who(side)], tone: side ? '#a3372b' : '#e4d8c0' });
    const name = formatSeat(f, seat);
    const far = side === me ? pips(board) : pips(board, true);
    const score = s.length > 1 ? `${s.score[side]} of ${s.length}` : '';
    const x = plate.x + (narrow ? 34 : 50);
    const fit = plate.x + plate.w - x - (narrow ? 58 : 8);
    labels.push(
      { id: `name:${side}`, x, y: plate.y + (narrow ? 20 : 30), text: name, size: narrow ? 15 : 20, align: 'start', look: 'strong', fit },
      { id: `pips:${side}`, x: narrow ? x : plate.x + 16, y: plate.y + (narrow ? 43 : 64), text: `${far} pips${narrow && score ? ` · ${s.score[side]}/${s.length}` : ''}`, short: String(far), size: narrow ? 13 : 17, align: 'start', fit: narrow ? fit : plate.w - 24 },
    );
    if (score && !narrow) labels.push({ id: `score:${side}`, x: plate.x + 16, y: plate.y + 93, text: score, size: 20, align: 'start', look: 'strong', fit: plate.w - 24 });
    return { id: `seat:${side}`, kind: 'seat', ...plate, owner: side, active: f.activeSeats.includes(seat), label: `${SEAT_SHAPES[side]} ${name}: ${NAMES[side]}, ${far} pips to go, ${men[side][BAR].length} on the bar, ${men[side][OFF].length} off${score ? `, ${score} points` : ''}` };
  });
  if (!narrow) for (let at = 1; at <= 24; at++) labels.push({ id: `number:${at}`, ...l.number(at), text: String(at), size: 14, colour: '#f0dfc0' });

  const badge = s.length === 1 ? undefined : s.crawford === 'now' && s.doubling ? `Game ${s.game} · Crawford` : `Game ${s.game} · to ${s.length}`;
  const confirm = waiting && { play: () => `Play ${written(stepsOf((waiting as { steps: string }).steps))}`, roll: () => 'Roll', double: () => `Double to ${s.cube!.value * 2}`, take: () => 'Take', drop: () => 'Drop', next: () => 'Next game' }[waiting.kind]();
  return {
    width: l.width, height: l.height, status: status(f, s, turn, waiting), badge, confirmLabel: confirm || undefined,
    items: [...seats, ...checkers, ...points, ...gear], labels, figures, aim: true, layout: l,
  };
}

/** The two colours of checker keep 7:1 between them, and each carries a line round its edge that keeps 3:1 against the felt and the points. */
export const COLOURS = {
  table: { felt: '#1f5646', points: ['#d3ae74', '#12362e'], man: ['#f4ead6', '#8a241d'], line: ['#5a4630', '#f3c9a6'] },
  light: { felt: '#ffffff', points: ['#ffffff', '#c9c9c9'], man: ['#ffffff', '#000000'], line: ['#000000', '#ffffff'] },
  dark: { felt: '#000000', points: ['#000000', '#4a4a4a'], man: ['#ffffff', '#000000'], line: ['#000000', '#ffffff'] },
} as const;
