// Millrace's semantic presentation model: the ponds step down the hill with a gate and a mill below each, the rain that has been laid hangs over
// the pond it falls on, and your hand lies at the bottom. Both renderers (through art.ts) and the mirror read it.
import { SEAT_SHAPES, type Frame, type ToGame } from '@boardgamecommons/core';
import { formatSeat, indexOf, type FigureSpot, type Item, type Label, type Scene, type Shown, type ShownStep } from '@boardgamecommons/presentation';
import type { Held, Move, Played, View } from '../src/index.ts';
import { SCENARIOS } from '../src/scenarios.ts';
import { due, front, HEAP, LETTERS, MILLS, ROUNDS, sum, WIND, type Front, type Order, type Use } from '../src/valley.ts';

export type Side = { on: number; rain: number; front: Front | null };
export type Thing =
  /** A card in your hand, in somebody else's, or laid. `small` cards show the rain alone. */
  | (Item & Side & { kind: 'card'; small: boolean; lit: boolean; open: boolean; bag: boolean })
  /** `room` is how many drops it is drawn to hold, and `bank` where it floods. */
  | (Item & { kind: 'pond'; mill: number; bank: number; room: number; unit: number; leaks: boolean; flooded: boolean })
  | (Item & { kind: 'water'; top: boolean })
  | (Item & { kind: 'mill'; mill: number; busy: boolean; ready: boolean; jammed: boolean })
  | (Item & { kind: 'wheel'; mill: number; busy: boolean })
  | (Item & { kind: 'bags'; count: number; open: boolean })
  | (Item & { kind: 'lanterns'; count: number; open: boolean })
  | (Item & { kind: 'seat'; active: boolean; wind: boolean })
  | (Item & { kind: 'shaft' })
  | (Item & { kind: 'sky' });
export interface MillScene extends Scene<Thing> {
  narrow: boolean;
  /** Where the hill lies, for painting it: the foot of each pond. */
  hill: { x: number; y: number; w: number }[];
  /** The last round, once its cards have been read, for celebrating it. */
  ended: { round: number; filled: number[]; spills: number[] } | null;
}

/** Each mill's colour. The letter says the same. */
export const TINT = ['#e0a458', '#7fb069', '#d9705a', '#a98bd0', '#5fb3b3'] as const;

const times = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;
export const orderText = (o: Order): string => (o.exact ? `=${o.at}` : `${o.at}+`);
const orderSaid = (o: Order): string => (o.exact ? `exactly ${o.at}` : `${o.at} or more`);
export const rainSaid = (c: { on: number; rain: number }): string => (c.rain ? `${c.rain} rain on ${MILLS[c.on]}` : 'no rain');

/** How a finished round is shown: the four cards turned over first, then what they did. */
export function steps(next: ToGame, prev: ToGame): ShownStep[] {
  const [a, b] = [next, prev].map((m) => (m.frame.view as unknown as View).last?.round ?? 0);
  return a > b ? [{ name: 'cards', ms: 2200 }] : [];
}

function status(f: Frame, v: View, showing: Played | null, card: Held | undefined): string {
  if (showing) return `Round ${showing.round}: the cards turn over.`;
  if (v.phase === 'won') return `The valley is safe. Every order was filled by round ${v.last!.round}.`;
  if (v.phase === 'lost') return v.end === 'flood' ? 'The valley flooded: there were no sandbags left.' : 'Too few rounds are left for the orders.';
  const mine = f.seat === null ? 0 : due(v, f.seat);
  if (mine) return card ? 'Your turn: open its gate, or fill a sandbag.' : `Your turn: lay ${mine === 1 ? 'a card' : times(mine, 'card')}.`;
  const left = f.activeSeats.map((s) => formatSeat(f, s));
  return `Waiting for ${left.length > 2 ? `${left.length} players` : left.join(' and ')}…`;
}

export function model({ frame: f, pending }: ToGame, narrow: boolean, local: string | null = null, shown?: Shown): MillScene {
  const v = f.view as unknown as View;
  const sc = SCENARIOS[v.valley - 1];
  const n = sc.banks.length;
  const last = v.last;
  // While the cards are being read, the valley is still as they found it.
  const showing = shown?.step === 'cards' && last ? last : null;
  const levels = showing ? showing.was : v.levels;
  const done = showing ? v.done.map((d, i) => d - Number(showing.filled.includes(i))) : v.done;
  const bags = showing ? v.bags + showing.used - showing.added : v.bags;
  const laid = showing ? showing.cards : v.laid;

  const items: Thing[] = [];
  const labels: Label[] = [];
  const figures: FigureSpot[] = [];
  const me = f.seat;
  const [W, H] = narrow ? [420, 700] : [1200, 640];
  const mine = me === null || showing || f.outcome ? 0 : due(v, me);

  // The card in hand, chosen or waiting for Confirm.
  const turn = `${v.round}:${mine}`;
  const one = mine ? (pending as Move | null) : null;
  const was = local?.startsWith('{') ? (JSON.parse(local) as { turn: string; card: number }) : null;
  const held = me === null ? [] : v.hands[me];
  const card = mine ? held.find((c) => c.n === (one ? one.card : was?.turn === turn ? was.card : null)) : undefined;
  const play = (move: Move) => {
    const moveIndex = indexOf(f.legalMoves, move);
    return moveIndex === undefined ? {} : { move, moveIndex, selected: one?.kind === move.kind && (move.kind === 'show' || (one as { use?: Use }).use === move.use) };
  };

  // The others at the table, and the wind when it plays: their cards show the rain they bring.
  const others: string[] = [...v.seats.filter((s) => s !== me), ...(v.wind.length || (showing && showing.cards.some((c) => c.seat === WIND)) ? [WIND] : [])];
  const gap = narrow ? 4 : 14;
  const pw = Math.min(narrow ? 206 : 384, (W - (narrow ? 8 : 40) - gap * (others.length - 1)) / Math.max(1, others.length));
  const px = (W - pw * others.length - gap * (others.length - 1)) / 2;
  const ph = narrow ? 72 : 100;
  const mini = narrow ? { w: 27, h: 38 } : { w: 50, h: 70 };
  others.forEach((seat, i) => {
    const x = px + i * (pw + gap);
    const y = narrow ? 2 : 8;
    const wind = seat === WIND;
    const cards = wind ? v.wind : v.hands[seat];
    const name = wind ? 'The wind' : formatSeat(f, seat);
    const active = !showing && !f.outcome && f.activeSeats.includes(seat);
    const own = v.laid.filter((c) => c.seat === seat).length;
    items.push({ id: `seat:${seat}`, kind: 'seat', active, wind, x, y, w: pw, h: ph, label: wind ? `The wind lays next: ${v.wind.length ? rainSaid(v.wind[0]) : 'nothing'}` : `${name}: ${cards.map((c) => (c.face ? `${rainSaid(c)}, opens ${MILLS[front(c.face).gate]} by ${front(c.face).open}` : rainSaid(c))).join('; ') || 'no cards'}${own ? `. Has laid ${times(own, 'card')}` : ''}` });
    const body = narrow ? 25 : 84;
    figures.push(...(wind ? [] : [{ seat, x: x + (narrow ? 14 : 48), y: y + ph - (narrow ? 8 : 8), size: narrow ? 28 : 76 }]));
    labels.push({ id: `name:${seat}`, x: x + (narrow ? 8 : body + 12), y: y + (narrow ? 11 : 15), text: name, short: wind ? 'Wind' : SEAT_SHAPES[v.seats.indexOf(seat) % SEAT_SHAPES.length], size: narrow ? 12 : 18, align: 'start', fit: pw - (narrow ? 12 : body + 20) });
    const room = pw - body - (narrow ? 8 : 18);
    const step = Math.min(mini.w + (narrow ? 2 : 6), cards.length > 1 ? (room - mini.w) / (cards.length - 1) : room);
    cards.forEach((c, k) => {
      const face = c.face ? front(c.face) : null;
      items.push({ id: `card:${c.n}`, kind: 'card', on: c.on, rain: c.rain, front: face, small: true, lit: Boolean(c.shown), open: false, bag: false, x: x + body + (narrow ? 4 : 10) + k * step, y: y + ph - mini.h - (narrow ? 3 : 4), ...mini, from: `seat:${seat}`, side: face ? 'face' : 'back', label: '' });
    });
  });

  // The hill: each pond a step lower than the last.
  const cw = narrow ? W : Math.min(286, (W - 24) / n);
  const x0 = narrow ? 0 : (W - cw * n) / 2;
  const rh = narrow ? Math.min(96, 400 / n) : 0;
  const lane = narrow ? { w: 27, h: 38 } : { w: 50, h: 70 };
  const hill: MillScene['hill'] = [];
  for (let i = 0; i < n; i++) {
    const at = narrow ? { x: 4 + i * 5, y: 80 + i * rh } : { x: x0 + i * cw, y: 116 + i * (n > 4 ? 22 : 27) };
    const pond = narrow ? { x: at.x + 66, y: at.y + 18, w: 120, h: rh - 26 } : { x: at.x + 8, y: at.y + 104, w: cw * 0.5, h: 112 };
    const room = Math.max(...sc.banks) + 1;
    const unit = (pond.h - 6) / room;
    const spilt = last && !showing ? last.spills[i] : 0;
    const orders = v.orders[i];
    const next = orders[done[i]] as Order | undefined;
    const falls = laid.filter((c) => c.on === i);
    const more = sum(falls.map((c) => c.rain));
    const twist = [sc.leak === i ? 'leaks 1 a round' : '', sc.jam?.gate === i ? `gate stops at ${sc.jam.most}` : '', sc.village !== undefined && i === n - 1 ? `village takes ${sc.village}` : '', sc.shaft?.includes(i) ? `turns with ${MILLS[sc.shaft[0] === i ? sc.shaft[1] : sc.shaft[0]]}` : ''].filter(Boolean).join(', ');
    hill.push({ x: pond.x, y: pond.y + pond.h, w: pond.w });
    items.push({
      id: `pond:${i}`, kind: 'pond', mill: i, bank: sc.banks[i], room, unit, leaks: sc.leak === i, flooded: spilt > 0, ...pond,
      label: `${MILLS[i]} pond: ${levels[i]} of ${sc.banks[i]}${more ? `, ${more} more rain coming` : ''}${spilt ? `. ${spilt} went over the bank` : ''}${sc.leak === i ? '. It leaks 1 a round' : ''}`,
    });
    for (let k = 0; k < levels[i]; k++)
      items.push({ id: `water:${i}:${k}`, kind: 'water', top: k === levels[i] - 1, x: pond.x + 4, y: pond.y + pond.h - 4 - (k + 1) * unit, w: pond.w - 8, h: unit, from: i && last && last.flows[i - 1] ? `pond:${i - 1}` : `sky:${i}`, to: i + 1 < n ? `pond:${i + 1}` : `mill:${i}`, label: '' });
    items.push({ id: `sky:${i}`, kind: 'sky', x: narrow ? at.x : pond.x, y: narrow ? pond.y : at.y + 4, w: narrow ? 62 : pond.w, h: narrow ? pond.h : 94, label: falls.length ? `Laid over ${MILLS[i]}: ${falls.map((c) => rainSaid(c)).join(', ')}` : '' });

    // The mill, its gate and its orders.
    const mill = narrow ? { x: pond.x + pond.w + 6, y: at.y + 2, w: W - 8 - (pond.x + pond.w + 6) - (n - 1 - i) * 5, h: rh - 6 } : { x: pond.x + pond.w + 4, y: pond.y - 10, w: cw * 0.5 - 18, h: 138 };
    const gate = card && front(card.face!).gate === i ? front(card.face!) : null;
    const turned = !showing && last?.filled.includes(i) === true;
    items.push({
      id: `mill:${i}`, kind: 'mill', mill: i, busy: turned, ready: gate !== null, jammed: sc.jam?.gate === i, ...mill,
      ...(gate ? play({ kind: 'lay', card: card!.n, use: 'open' }) : {}), dropTarget: mine > 0,
      about: gate ? 'More water leaves the pond, down to the next.' : undefined,
      label: `${MILLS[i]} mill: ${next ? `order for ${orderSaid(next)}` : 'every order filled'}${next && orders.length - done[i] > 1 ? `, then ${orders.slice(done[i] + 1).map(orderSaid).join(', ')}` : ''}${twist ? `. ${twist}` : ''}${last && !showing ? `. ${last.flows[i]} went through last round` : ''}${gate ? `. Open its gate by ${gate.open}` : ''}`,
      data: { mill: LETTERS[i] }, raise: 0,
    });
    const r = narrow ? 17 : 27;
    items.push({ id: `wheel:${i}`, kind: 'wheel', mill: i, busy: turned, tilt: done[i] * 60, x: mill.x + 6, y: mill.y + mill.h - r * 2 - 6, w: r * 2, h: r * 2, label: '' });
    const right = mill.x + mill.w - (narrow ? 8 : 10);
    labels.push(
      { id: `pond:${i}`, x: pond.x + (narrow ? 0 : 2), y: narrow ? at.y + 9 : pond.y + pond.h + 17, text: MILLS[i], short: LETTERS[i], fit: narrow ? 60 : pond.w * 0.66, size: narrow ? 13 : 19, align: 'start', look: 'strong' },
      { id: `level:${i}`, x: pond.x + pond.w, y: narrow ? at.y + 9 : pond.y + pond.h + 17, text: `${levels[i]}/${sc.banks[i]}${more && narrow ? ` +${more}` : ''}`, size: narrow ? 13 : 19, align: 'end' },
      { id: `order:${i}`, x: right, y: mill.y + (narrow ? 17 : 27), text: next ? orderText(next) : '✓', size: narrow ? 24 : 38, align: 'end', look: 'strong' },
    );
    if (more && !narrow) labels.push({ id: `rain:${i}`, x: pond.x + pond.w, y: pond.y - 13, text: `+${more}`, size: 19, align: 'end', look: 'strong' });
    const later = orders.slice(done[i] + 1);
    // Three to a line on a wide table, clear of the wheel.
    const lines = narrow ? [later] : [later.slice(0, 3), later.slice(3)];
    lines.forEach((line, k) => line.length && labels.push({ id: `later:${i}:${k}`, x: right, y: mill.y + (narrow ? 37 : 58 + k * 24), text: line.map(orderText).join(' '), size: narrow ? 13 : 19, align: 'end', fit: mill.w - (narrow ? 50 : 16) }));
    if (twist) labels.push({ id: `twist:${i}`, x: narrow ? right : pond.x + 2, y: narrow ? mill.y + mill.h - 9 : pond.y + pond.h + 43, text: twist, size: narrow ? 12 : 16, align: narrow ? 'end' : 'start', fit: narrow ? mill.w - 46 : cw - 14 });
    if (last && !showing && last.flows[i]) labels.push({ id: `flow:${i}`, x: narrow ? mill.x + 8 : right, y: narrow ? mill.y + 10 : mill.y + mill.h - 16, text: `↓${last.flows[i]}`, size: narrow ? 13 : 20, align: narrow ? 'start' : 'end' });
    falls.forEach((c, k) => {
      const face = c.face ? front(c.face) : null;
      const step = Math.min(lane.w + 4, falls.length > 1 ? ((narrow ? 62 : pond.w) - lane.w) / (falls.length - 1) : 0);
      items.push({ id: `card:${c.n}`, kind: 'card', on: c.on, rain: c.rain, front: face, small: true, lit: false, open: false, bag: c.bag === true, x: (narrow ? at.x : pond.x) + k * step, y: narrow ? pond.y + (pond.h - lane.h) / 2 : at.y + 12, ...lane, side: face ? 'face' : 'back', from: `seat:${c.seat}`, label: `${c.seat === WIND ? 'The wind' : formatSeat(f, c.seat)} laid ${rainSaid(c)}${face ? `, ${c.bag ? 'as a sandbag' : `opens ${MILLS[face.gate]} by ${face.open}`}` : ''}` });
    });
  }
  if (sc.shaft) {
    const [a, b] = sc.shaft.map((i) => items.find((t) => t.id === `wheel:${i}`)!);
    items.unshift({ id: 'shaft', kind: 'shaft', x: Math.min(a.x, b.x) + a.w / 2, y: a.y + a.h / 2, w: Math.max(8, b.x - a.x), h: Math.max(8, b.y - a.y), label: '' });
  }

  // The sandbags and the lanterns, on either side of your own figure and hand.
  const heap = narrow ? { x: 6, y: 492, w: 150, h: 54 } : { x: 930, y: 512, w: 124, h: 116 };
  const lamp = narrow ? { x: 264, y: 492, w: 150, h: 54 } : { x: 1066, y: 512, w: 124, h: 116 };
  const target = mine > 0;
  items.push({ id: 'bags', kind: 'bags', count: bags, open: Boolean(card), ...heap, ...(card ? play({ kind: 'lay', card: card.n, use: 'bag' }) : {}), dropTarget: target, about: card ? 'Its rain still falls, but its gate stays shut.' : undefined, label: `${times(bags, 'sandbag')} of ${HEAP}${card ? '. Fill one with this card' : ''}`, data: { bags: String(bags) }, raise: 0 });
  labels.push({ id: 'bags', x: heap.x + heap.w - (narrow ? 12 : 14), y: heap.y + (narrow ? 27 : 26), text: String(bags), size: narrow ? 26 : 38, align: 'end', look: 'strong' });
  if (v.seats.length > 1 && (sc.lanterns ?? 1) > 0) {
    const may = card && !card.shown && v.lanterns > 0;
    items.push({ id: 'lanterns', kind: 'lanterns', count: v.lanterns, open: Boolean(may), ...lamp, ...(may ? play({ kind: 'show', card: card.n }) : {}), dropTarget: target, about: may ? 'Everyone can read the whole card until you lay it.' : undefined, label: `${times(v.lanterns, 'lantern')}${may ? '. Show this card to everyone' : ''}`, data: { lanterns: String(v.lanterns) }, raise: 0 });
    labels.push({ id: 'lanterns', x: lamp.x + lamp.w - (narrow ? 12 : 14), y: lamp.y + (narrow ? 27 : 26), text: String(v.lanterns), size: narrow ? 26 : 38, align: 'end', look: 'strong' });
  }

  if (me !== null) {
    const seat = narrow ? { x: 164, y: 490, w: 92, h: 58 } : { x: 14, y: 512, w: 190, h: 116 };
    items.push({ id: `seat:${me}`, kind: 'seat', active: mine > 0, wind: false, ...seat, label: `${formatSeat(f, me)}: ${times(held.length, 'card')} in hand` });
    figures.push({ seat: me, x: seat.x + seat.w / 2, y: seat.y + seat.h - (narrow ? 17 : 34), size: narrow ? 36 : 74 });
    labels.push({ id: `name:${me}`, x: seat.x + seat.w / 2, y: seat.y + seat.h - (narrow ? 7 : 13), text: formatSeat(f, me), size: narrow ? 12 : 18, fit: seat.w - 8 });
    const size = narrow ? { w: 78, h: 132, gap: 4, y: 560 } : { w: 104, h: 134, gap: 12, y: 498 };
    const left = (narrow ? W / 2 : 566) - (held.length * (size.w + size.gap) - size.gap) / 2;
    held.forEach((c, i) => {
      const face = front(c.face!);
      const open = mine > 0;
      const move: Move = { kind: 'lay', card: c.n, use: 'open' };
      items.push({
        id: `card:${c.n}`, kind: 'card', on: c.on, rain: c.rain, front: face, small: false, lit: Boolean(c.shown), open, bag: false, x: left + i * (size.w + size.gap), y: size.y, w: size.w, h: size.h, raise: narrow ? 8 : 12,
        ...(open ? { select: JSON.stringify({ turn, card: c.n }), move, moveIndex: indexOf(f.legalMoves, move), selected: card?.n === c.n } : {}),
        draggable: open, swing: true, stuff: 'card', onto: [`mill:${face.gate}`, 'bags', 'lanterns'], from: 'sky:0', side: 'face',
        label: `${rainSaid(c)}, opens ${MILLS[face.gate]} by ${face.open}${c.shown ? ', shown to everyone' : ''}`, data: { card: String(c.n) },
      });
    });
  }

  const left = sum(v.orders.map((o, i) => o.length - done[i]));
  return {
    width: W,
    height: H,
    narrow,
    status: status(f, v, showing, card),
    badge: `${sc.name} · Round ${showing?.round ?? v.round} of ${ROUNDS}${f.outcome ? '' : ` · ${times(left, 'order')} left`}`,
    confirmLabel: one?.kind === 'show' ? 'Show this card' : one?.kind === 'lay' && card ? (one.use === 'bag' ? 'Fill a sandbag' : `Open ${MILLS[front(card.face!).gate]} by ${front(card.face!).open}`) : undefined,
    items,
    labels,
    figures,
    hill,
    shownTo: showing ? f.seq - 1 : f.seq,
    ended: last && !showing ? { round: last.round, filled: last.filled, spills: last.spills } : null,
  };
}
