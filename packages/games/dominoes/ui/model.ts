// The semantic presentation model for Dominoes: the line in the middle, the others' tiles from behind, the boneyard, and your own tiles standing in
// front of you. Both renderers (through art.ts) and the mirror read it.
import { SEAT_SHAPES, type Frame, type Json, type ToGame } from '@boardgamecommons/core';
import { chainLayout, dominoName, dominoRack, formatSeat, indexOf, type ChainPlace, type DominoEnds, type FigureSpot, type Item, type Label, type Scene } from '@boardgamecommons/presentation';
import type { View } from '../src/index.ts';
import { handSize, scoreEnds } from '../src/score.ts';
import { layout } from './layout.ts';

export type Thing =
  /** A tile, face up or (`ends` null) face down. `shade` is one you may not play now, and `open` one laid open at the end of a hand. */
  | (Item & { kind: 'domino'; ends: DominoEnds | null; shade: boolean })
  /** A player's plate, with the backs of another player's tiles on it. */
  | (Item & { kind: 'seat'; tiles: number; active: boolean; rack: { x: number; y: number; w: number; h: number; middle: boolean } })
  | (Item & { kind: 'yard'; count: number })
  | (Item & { kind: 'pass' })
  /** Where the chosen tile would lie, inside a target large enough for a finger. */
  | (Item & { kind: 'end'; spot: { x: number; y: number; w: number; h: number } })
  /** Where a dragged tile may be let go. */
  | (Item & { kind: 'zone' });
export interface DominoScene extends Scene<Thing> {
  /** The room for the line, for the art. */
  cloth: { x: number; y: number; w: number; h: number };
  /** Each side's score, and a seat to celebrate a change at. */
  shown: Record<string, { score: number; at: string }>;
}

type End = 'left' | 'right';
type Pending = { kind?: string; tile?: string; end?: End } | null;
const TONES = ['#ffd98a', '#a9d8f5', '#f5b3a0', '#bfe3b4'];
const PAIR_TONES = ['#ffd98a', '#dfe7ee'];
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
const numbers = (tile: string) => tile.split('-').map(Number) as [number, number];
const pipsOn = (tiles: readonly string[]) => tiles.reduce((n, t) => n + numbers(t)[0] + numbers(t)[1], 0);
const nameOf = (tile: string) => dominoName(numbers(tile));

/** A side as players read it: a pair's name, or its only player. */
const sideName = (f: Frame, v: View, side: string) => (v.house.pairs ? side : formatSeat(f, side));

function status(f: Frame, v: View): string {
  if (f.outcome) return `Game over: ${f.outcome.winners.map((w) => formatSeat(f, w)).join(' and ')} won.`;
  const mine = f.seat !== null && f.activeSeats.includes(f.seat);
  if (v.phase === 'count') {
    const { out, side, points } = v.lastHand!;
    const how = side === null ? 'Blocked and level: nobody scores.' : out === null ? `Blocked: ${sideName(f, v, side)} +${points}.` : `${formatSeat(f, out)} went out: ${v.house.pairs ? `${side} ` : ''}+${points}.`;
    return `${how} ${mine ? 'Tap Deal.' : 'Waiting for the others…'}`;
  }
  if (!mine) return f.seat === null ? 'Watching.' : `Waiting for ${formatSeat(f, v.turn)}…`;
  const at = v.line.tiles;
  if (!at.length) return v.must ? `Your turn: begin with your ${nameOf(v.must)}.` : 'Your turn: begin with any tile.';
  const kind = (f.legalMoves[0] as { kind?: string } | undefined)?.kind;
  if (kind === 'draw') return 'Your turn: nothing fits, so draw.';
  if (kind === 'pass') return 'Your turn: nothing fits, so pass.';
  const [a, b] = [at[0].left, at.at(-1)!.right];
  return `Your turn: match ${a === b ? `the ${a}` : `the ${a} or the ${b}`}.`;
}

export function model({ frame: f, pending: sent }: ToGame, narrow: boolean, local: string | null = null): DominoScene {
  const v = f.view as unknown as View;
  const pending = sent as Pending;
  const n = v.seats.length;
  const me = f.seat ? Math.max(0, v.seats.indexOf(f.seat)) : 0;
  // Clockwise from you: the next player is on your left.
  const around = v.seats.map((_, i) => v.seats[(me + i) % n]);
  const own = around[0];
  const mine = f.seat !== null && f.activeSeats.includes(f.seat);
  const playing = v.phase === 'play' && mine;
  // Someone who only watches sees the first player's tiles from behind too.
  const held = f.seat === null ? (v.shown?.[own] ?? null) : v.hand;
  const count = held?.length ?? v.handSizes[own];
  const most = v.shown ? Math.max(0, ...around.slice(1).map((s) => v.shown![s].length)) : 0;
  const at = layout(narrow, n - 1, count, most);
  const { width, height } = at;
  const items: Thing[] = [];
  const labels: Label[] = [];
  const figures: FigureSpot[] = [];
  const sides = [...new Set(v.seats.map((s) => v.sides[s]))];
  const tones = v.house.pairs ? PAIR_TONES : TONES;

  around.forEach((seat, k) => {
    const name = formatSeat(f, seat);
    const side = v.sides[seat];
    const spot = k ? at.others[k - 1] : at.me;
    const score = v.scores[side];
    const left = v.shown ? pipsOn(v.shown[seat]) : null;
    const passed = v.passed.includes(seat);
    const facts = [`${v.house.pairs ? `${side} ` : ''}${plural(score, 'point')}`, plural(v.handSizes[seat], 'tile'), ...(left === null ? [] : [`${plural(left, 'pip')} left`]), ...(passed ? ['passed'] : []), ...(v.phase === 'count' && v.ready[seat] ? ['ready'] : [])];
    items.push({ id: `seat:${seat}`, kind: 'seat', ...spot.box, tiles: k && !v.shown ? v.handSizes[seat] : 0, rack: k ? at.others[k - 1].rack : { x: 0, y: 0, w: 0, h: 0, middle: false }, active: !f.outcome && f.activeSeats.includes(seat), label: `${name}: ${facts.join(', ')}` });
    figures.push({ seat, ...spot.figure });
    const { x, y, align, fit } = spot.words;
    const [shape, tone] = [SEAT_SHAPES[v.seats.indexOf(seat) % SEAT_SHAPES.length], tones[sides.indexOf(side)]];
    const total = `${v.house.pairs ? `${side} ` : ''}${score}`;
    const more = left !== null && !k ? `${total} · ${plural(left, 'pip')}` : passed ? `${total} · Pass` : total;
    if (k === 0 && narrow) labels.push({ id: `name:${seat}`, x, y, text: `${shape} ${name}  ${more}`, short: `${shape} ${score}`, size: 17, fit, look: 'strong', tone });
    // The name and the score share a line beside a rack with room to spare, and stand one over the other on a phone.
    else if (k && !narrow) {
      labels.push(
        { id: `name:${seat}`, x, y, text: `${shape} ${name}`, short: shape, size: 21, align, fit: fit - 134, look: 'plain', tone },
        { id: `score:${seat}`, x: x + fit, y, text: more, short: String(score), size: 26, align: 'end', fit: 130, look: 'strong', tone },
      );
    } else {
      labels.push(
        { id: `name:${seat}`, x, y, text: `${shape} ${name}`, short: shape, size: narrow ? 14 : 21, align, fit, look: 'plain', tone },
        { id: `score:${seat}`, x, y: y + (narrow ? 20 : 34), text: more, short: String(score), size: narrow ? 17 : 28, align, fit, look: 'strong', tone },
      );
    }
    if (!k || !v.shown) return;
    const { open, rack, box } = at.others[k - 1];
    labels.push({ id: `pips:${seat}`, x: box.x + rack.x + (rack.middle ? rack.w / 2 : 0), y: box.y + rack.y + rack.h / 2, text: plural(left!, 'pip'), size: narrow ? 16 : 24, align: rack.middle ? 'middle' : 'start', fit: rack.w, look: 'plain' });
    const lay = dominoRack(v.shown[seat].length, { x: open.x + open.w / 2, bottom: open.y + open.h, width: open.w, height: open.h, most: open.h / 2, least: open.h / 2, gap: 3 });
    v.shown[seat].forEach((t, i) => items.push({ id: `shown:${t}`, piece: `tile:${t}`, from: `seat:${seat}`, to: 'yard', kind: 'domino', ...lay[i], ends: numbers(t), shade: false, label: `${name} had the ${nameOf(t)}`, stuff: 'tile' }));
  });

  // The boneyard. Between hands it is where the next deal comes from.
  const drawing: Json = { kind: v.phase === 'count' ? 'next' : 'draw' };
  const mayDraw = mine ? indexOf(f.legalMoves, drawing) : undefined;
  const yardUse = v.phase === 'count' ? { about: 'The next hand is dealt once everyone is ready.' } : { about: 'Draw only when none of your tiles fits.' };
  // The tile a hand would take from it lies under the boneyard, so that a press finds the boneyard.
  if (playing && mayDraw !== undefined) {
    const w = narrow ? 24 : 46;
    items.push({ id: 'drawn', kind: 'domino', unseen: true, x: at.yard.x + (at.yard.w - w) / 2, y: at.yard.y + (at.yard.h - w * 2) / 2, w, h: w * 2, ends: null, shade: false, label: '', draggable: true, onto: ['hand'], stuff: 'tile' });
    const top = Math.min(...at.hand.map((t) => t.y));
    items.push({ id: 'hand', kind: 'zone', unseen: true, x: 0, y: top - 4, w: width, h: height - top + 4, label: '', dropTarget: true });
  }
  if (v.phase !== 'over')
    items.push({
      id: 'yard', kind: 'yard', ...at.yard, count: v.yard, raise: 0, ...yardUse,
      label: v.phase === 'count' && mine ? 'Deal the next hand' : `Boneyard: ${plural(v.yard, 'tile')}${v.house.rules === 'block' ? '' : `, ${v.left} to draw`}`,
      ...(f.seat !== null && (v.phase === 'count' ? mine : v.house.rules !== 'block') ? { move: drawing, moveIndex: mayDraw, selected: pending?.kind === drawing.kind } : {}),
      ...(playing && mayDraw !== undefined ? { brings: 'drawn' } : {}),
    });
  if (v.phase === 'count' && mine) labels.push({ id: 'yard', x: at.yard.x + at.yard.w / 2, y: at.yard.y + at.yard.h / 2, text: 'Deal', size: narrow ? 18 : 28, look: 'badge' });
  if (v.phase === 'play') labels.push({ id: 'yard', x: at.yard.x + at.yard.w / 2, y: at.yard.y + at.yard.h / 2, text: String(v.house.rules === 'block' ? v.yard : v.left), size: narrow ? 16 : 24, look: 'badge' });
  // The line. The seat that played its newest tile is where that tile comes from.
  const tiles = v.line.tiles;
  const reach = v.house.rules === 'block' ? n * handSize(n, v.house.set, v.house.pairs) : (v.house.set === 9 ? 55 : 28) - 2;
  const unit = narrow ? 34 : 54;
  const lineOf = (doubles: boolean[], first: number) => chainLayout(doubles, { first, box: at.line, most: reach, unit });
  const chain = lineOf(tiles.map((t) => t.left === t.right), v.line.first);
  const by = f.log.at(-1)?.events.find((e) => e.type === 'dominoes.play');
  tiles.forEach((t, i) => {
    const { flip, ...spot } = chain.places[i];
    const end = tiles.length === 1 ? ', the only tile' : i === 0 ? ', the left end' : i === tiles.length - 1 ? ', the right end' : '';
    items.push({ id: `line:${t.tile}`, piece: `tile:${t.tile}`, from: by?.tile === t.tile ? `seat:${by.seat}` : undefined, to: 'yard', kind: 'domino', ...spot, ends: flip ? [t.right, t.left] : [t.left, t.right], shade: false, label: `${nameOf(t.tile)}${end}`, stuff: 'tile' });
  });
  const total = tiles.length > 1 ? [tiles[0], tiles.at(-1)!].map((t, i) => (t.left === t.right ? 2 : 1) * (i ? t.right : t.left)) : tiles.length ? [tiles[0].left, tiles[0].right] : [0, 0];
  const passing = playing && indexOf(f.legalMoves, { kind: 'pass' }) !== undefined;
  if (v.house.rules === 'fives' && tiles.length && !passing) labels.push({ id: 'total', ...at.total, text: `Ends ${total[0] + total[1]}`, short: String(total[0] + total[1]), fit: narrow ? 74 : 172, size: narrow ? 16 : 26, look: 'strong' });

  /** What joining `tile` to `end` would score in Fives. */
  const worth = (tile: string, end: End): number => {
    if (v.house.rules !== 'fives') return 0;
    const [a, b] = numbers(tile);
    const near = end === 'left' ? tiles[0].left : tiles.at(-1)!.right;
    return scoreEnds((a === b ? 2 : 1) * (near === a ? b : a) + total[end === 'left' ? 1 : 0]);
  };
  const placeFor = (tile: string, end: End | null): Omit<ChainPlace, 'flip'> => {
    const [a, b] = numbers(tile);
    const { flip: _, ...spot } = end === null ? lineOf([a === b], 0).places[0] : chain.ends![end][a === b ? 'across' : 'along'];
    return spot;
  };

  // Everything above your tiles is table, so a tile that can go only one way needs only a short pull.
  const cloth = { x: 0, y: 0, w: width, h: Math.min(height - 40, ...at.hand.map((t) => t.y)) - (narrow ? 20 : 30) };
  const turnKey = `${v.handNo}:${tiles.length}:`;
  const chosen = pending?.tile ?? (pending === null && playing && local?.startsWith(turnKey) ? local.slice(turnKey.length) : undefined);
  const zones = new Set<string>();
  const zone = (tile: string, end: End | null): string => {
    const id = `to:${end ?? 'first'}${numbers(tile)[0] === numbers(tile)[1] ? ':double' : ''}`;
    if (!zones.has(id)) items.push({ id, kind: 'zone', unseen: true, ...cloth, rest: placeFor(tile, end), label: '', dropTarget: true });
    zones.add(id);
    return id;
  };

  // The tiles you may play stand up from the rest, where there is no row above them.
  const lift = new Set(at.hand.map((t) => t.y)).size > 1 ? 0 : narrow ? 8 : 14;
  const hand: Thing[] = [];
  for (let i = 0; i < count; i++) {
    if (f.seat === null && !held) {
      hand.push({ id: `back:${i}`, kind: 'domino', ...at.hand[i], ends: null, shade: false, label: '' });
      continue;
    }
    const t = held![i];
    const lead: Json = { kind: 'lead', tile: t };
    const ways = (['left', 'right'] as const).map((end) => ({ end, index: indexOf(f.legalMoves, { kind: 'play', tile: t, end }) })).filter((w) => w.index !== undefined);
    const first = ways[0];
    const moveIndex = playing ? (tiles.length ? first?.index : indexOf(f.legalMoves, lead)) : undefined;
    const legal = moveIndex !== undefined;
    const both = ways.length === 2;
    const best = Math.max(0, ...ways.map((w) => worth(t, w.end)), tiles.length || v.house.rules !== 'fives' ? 0 : scoreEnds(pipsOn([t])));
    const move: Json = tiles.length ? { kind: 'play', tile: t, end: first?.end ?? 'left' } : lead;
    hand.push({
      id: `hand:${t}`, piece: `tile:${t}`, from: 'yard', to: 'yard', kind: 'domino', ...at.hand[i],
      y: at.hand[i].y - (legal ? lift : 0),
      ends: numbers(t), shade: playing && !legal, stuff: 'tile',
      ...(f.seat !== null && v.phase === 'play' ? { move, moveIndex } : {}),
      about: 'A tile joins the line where one of its numbers matches an open end.',
      selected: playing && pending?.tile === t,
      raise: narrow ? 12 : 20,
      draggable: playing,
      ...(both ? { select: turnKey + t, lifts: turnKey + t, onto: ['end:left', 'end:right'] } : { onto: legal ? [zone(t, first?.end ?? null)] : playing ? ['refuse'] : [] }),
      ...(legal && tiles.length ? { preview: { light: ways.map((w) => `line:${(w.end === 'left' ? tiles[0] : tiles.at(-1)!).tile}`), ...(best && !both ? { value: `+${best}` } : {}) } } : {}),
      label: `${nameOf(t)}${legal ? `, play${best ? ` for ${both ? 'up to ' : ''}${best}` : ''}` : ''}`,
      data: { tile: t, ...(both ? { both: 'true' } : {}) },
    });
  }
  // A tile that doesn't fit may be held over the table too, and the rules then say why not.
  if (hand.some((h) => h.onto?.[0] === 'refuse')) items.push({ id: 'refuse', kind: 'zone', unseen: true, ...cloth, label: '', dropTarget: true });

  if (passing) {
    const move: Json = { kind: 'pass' };
    items.push({ id: 'pass', kind: 'pass', ...at.pass, move, moveIndex: indexOf(f.legalMoves, move), selected: pending?.kind === 'pass', raise: 0, label: 'Pass', draggable: true, onto: ['refuse'], stuff: 'wood' });
    labels.push({ id: 'pass', x: at.pass.x + at.pass.w / 2, y: at.pass.y + at.pass.h / 2, text: 'Pass', size: narrow ? 19 : 28, within: { w: at.pass.w - 8, h: at.pass.h * 0.7 }, look: 'strong', colour: '#2a1c10' });
  }

  // Where the chosen tile would go. One that fits both ends is offered at each.
  if (playing && chosen !== undefined && v.hand.includes(chosen) && tiles.length) {
    const ends = (['left', 'right'] as const).filter((end) => indexOf(f.legalMoves, { kind: 'play', tile: chosen, end }) !== undefined);
    for (const end of ends) {
      const spot = placeFor(chosen, end);
      const [w, h] = [Math.max(spot.w, at.finger), Math.max(spot.h, at.finger)];
      const move: Json = { kind: 'play', tile: chosen, end };
      const box = { x: spot.x + (spot.w - w) / 2, y: spot.y + (spot.h - h) / 2, w, h };
      const points = worth(chosen, end);
      const near = end === 'left' ? tiles[0] : tiles.at(-1)!;
      items.push({
        id: `end:${end}`, kind: 'end', ...box, raise: 0, spot: { x: spot.x - box.x, y: spot.y - box.y, w: spot.w, h: spot.h }, selected: pending?.tile === chosen && pending.end === end,
        label: ends.length > 1 ? `${nameOf(chosen)} at the ${end} end, by the ${nameOf(near.tile)}${points ? `, for ${points}` : ''}` : '',
        ...(ends.length > 1 ? { move, moveIndex: indexOf(f.legalMoves, move), dropTarget: true, preview: { light: [`line:${near.tile}`], ...(points ? { value: `+${points}` } : {}) }, data: { end } } : {}),
      });
    }
  }
  items.push(...hand);

  const least = count && playing ? at.hand[0].w : at.finger;
  return {
    width, height, status: status(f, v),
    // A hand grown past what fits is panned on a touch screen, so that every tile stays large enough for a finger.
    ...(least < (narrow ? 47 : 60) ? { minWidth: Math.ceil((44 / least) * width) } : {}),
    badge: `Hand ${v.handNo + 1} · to ${v.house.target}`,
    confirmLabel: pending?.tile ? `Play ${nameOf(pending.tile)}` : pending?.kind === 'draw' ? 'Draw a tile' : pending?.kind === 'pass' ? 'Pass' : pending?.kind === 'next' ? 'Deal the next hand' : undefined,
    items, labels, figures,
    cloth: at.line,
    shown: Object.fromEntries(sides.map((side) => [side, { score: v.scores[side], at: `seat:${around.find((s) => v.sides[s] === side)}` }])),
  };
}
