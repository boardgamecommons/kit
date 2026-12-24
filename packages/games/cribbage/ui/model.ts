// Cribbage's semantic presentation model: the pegboard, the other players, the cards played towards 31, and after that each hand counted out one
// score at a time. Both renderers (through art.ts) and the mirror read it.
import { SEAT_SHAPES, type Frame, type Json, type ToGame } from '@boardgamecommons/core';
import { cardName, cardRank, cardShort, cardTable, formatSeat, indexOf, scoreSheet, type CardScene, type CardThing, type FigureSpot, type Item, type Label, type Place } from '@boardgamecommons/presentation';
import type { Count, View } from '../src/index.ts';
import { pegboard, type Pegboard } from './board.ts';
import type { Counting } from './counting.ts';
import { plural, stepName, whose } from './words.ts';

export type Thing =
  | CardThing
  | (Item & { kind: 'board' })
  /** `back` marks the peg left where the side was before its last score. */
  | (Item & { kind: 'peg'; tone: string; back: boolean })
  /** The cards nobody holds. Tapping it deals again. */
  | (Item & { kind: 'deck' })
  /** A counted hand, to look at again. */
  | (Item & { kind: 'tab' })
  /** What a hand may be said to be worth. */
  | (Item & { kind: 'number' });

export interface CribbageScene extends CardScene<Thing> {
  pegs: Pegboard;
  tones: string[];
  /** Each side's score as the table shows it, and a seat of that side, for celebrating a change. */
  shown: Record<string, { score: number; at: string }>;
}

const TONES = ['#e8b04a', '#6fb7ea', '#e67a63'];
const PAIR_TONES = ['#ffd98a', '#dfe7ee'];
const BOARD = '#7a4a26';

/** What a card adds to the count. The rules' own `value` would bring all of tabletop into the page. */
const ORDER = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
const order = (card: string) => ORDER.indexOf(cardRank(card)) + 1;
const value = (card: string) => Math.min(10, order(card));

/** The throw being put together, kept by the frame until it is whole. */
function parseStaged(local: string | null, v: View, pending: ToGame['pending'], most: number): string[] {
  const p = pending as { kind?: string; cards?: unknown } | null;
  const from = p?.kind === 'discard' && Array.isArray(p.cards) ? p.cards.map(String) : local?.startsWith(`${v.dealNo}:`) ? local.slice(`${v.dealNo}:`.length).split(',') : [];
  return from.filter((c, i, a) => v.hand.includes(c) && a.indexOf(c) === i).slice(0, most);
}

/** The scores to show while a hand is being counted out: the rules have already added every hand in the same move. */
function scoresAt(f: Frame, v: View, live: Counting | null): Record<string, number> {
  const events = live && f.log.findLast((e) => e.events.some((ev) => ev.type === 'cribbage.counted'))?.events;
  if (!live || !events) return v.scores;
  // Which hand each score came with. The first of these events belongs to the hand after the ones counted before.
  let count = v.counts.length - events.filter((ev) => ev.type === 'cribbage.counted').length - 1;
  const made: { side: string; score: number; points: number; count: number }[] = [];
  for (const ev of events) {
    if (ev.type === 'cribbage.counted') count++;
    if (ev.type === 'cribbage.scored') made.push({ side: v.sides[String(ev.seat)], score: Number(ev.score), points: Number(ev.points), count });
  }
  const said = v.counts[live.index].claimed === null ? v.counts[live.index].steps.slice(0, live.steps).reduce((n, s) => n + s.points, 0) : 0;
  return Object.fromEntries(
    Object.keys(v.scores).map((side) => {
      const own = made.filter((m) => m.side === side);
      if (!own.length) return [side, v.scores[side]];
      // Only the very last score can stop short at the target, and `back` says where that one started.
      const start = own.length > 1 ? own[0].score - own[0].points : v.back[side];
      const before = own.findLast((m) => m.count < live.index)?.score ?? start;
      return [side, Math.min(v.house.target, before + (v.sides[v.counts[live.index].seat] === side ? said : 0))];
    }),
  );
}

/** Where the count before this one began. A count ends only when no card left would fit, so the first that doesn't fit began the next. */
function lastRun(v: View): number {
  let [start, sum] = [0, 0];
  v.pile.forEach((p, i) => {
    if (sum + value(p.card) > 31) [start, sum] = [i, 0];
    sum += value(p.card);
  });
  return start;
}

function status(f: Frame, v: View, staged: number, most: number, counting: boolean): string {
  if (f.outcome && !counting) return `Game over: ${f.outcome.winners.map((w) => formatSeat(f, w)).join(' and ')} won.`;
  const mine = f.seat !== null && f.activeSeats.includes(f.seat);
  const name = (s: string) => formatSeat(f, s);
  if (v.phase === 'discard') {
    if (!mine) return f.seat ? 'Waiting for the others to choose…' : 'Watching.';
    const left = most - staged;
    return left ? `Your turn: ${left}${staged ? ' more' : ''} card${left === 1 ? '' : 's'} for ${whose(name(v.dealer))} crib.` : `Your turn: ready for ${whose(name(v.dealer))} crib.`;
  }
  if (v.phase === 'play') return mine ? 'Your turn: play a card.' : `Waiting for ${name(v.turn!)}…`;
  if (counting) return 'Counting the hands…';
  const crib = v.showing?.crib ? 'crib' : 'hand';
  if (v.phase === 'claim') return mine ? `Your turn: what is your ${crib} worth?` : `Waiting for ${name(v.showing!.seat)} to count…`;
  if (v.phase === 'call') return mine ? `Your turn: is it ${v.claim}, or more?` : 'Waiting for the others to answer…';
  return mine ? 'Your turn: tap the deck to go on.' : 'Waiting for the others…';
}

const PHASE: Record<View['phase'], string> = { discard: 'Crib', play: 'Play', claim: 'Count', call: 'Count', show: 'Count', over: 'Finished' };

export function model({ frame: f, pending }: ToGame, narrow: boolean, local: string | null = null, extra?: unknown): CribbageScene {
  const v = f.view as unknown as View;
  const table = cardTable(narrow);
  const { width: W, height: H, card } = table;
  // On a phone the pegboard runs along the top, so everything under it moves down.
  const down = narrow ? 44 : 0;
  const centre = { x: table.centre.x, y: narrow ? 306 : 305 };
  const items: Thing[] = [];
  const labels: Label[] = [];
  const name = (s: string) => formatSeat(f, s);
  const shape = (s: string) => SEAT_SHAPES[v.seats.indexOf(s) % SEAT_SHAPES.length];
  const mine = f.seat !== null && f.activeSeats.includes(f.seat);
  const chosen = pending as { kind?: string; card?: string; points?: number; cards?: string[] } | null;

  // You sit at the bottom, and the others round the table from your left.
  const n = v.seats.length;
  const me = f.seat ? Math.max(0, v.seats.indexOf(f.seat)) : 0;
  const around = v.seats.map((_, i) => v.seats[(me + i) % n]);
  const placeOf = (seat: string) => (n === 2 ? [0, 2] : n === 3 ? [0, 1, 3] : [0, 1, 2, 3])[around.indexOf(seat)];
  const seatAt = (seat: string) => {
    const k = placeOf(seat);
    const at = table.seat(k);
    const dy = k ? down : 0;
    const shift = <T extends { y: number }>(p: T): T => ({ ...p, y: p.y + dy });
    // The crib is wider than a pile of tricks, so on a phone it stands clear of the name across.
    // On a wide table the right-hand player's lies on their far side, clear of the hand on show.
    const aside = narrow ? (k === 2 ? 22 : 0) : k === 3 ? at.pile.x + at.pile.w - at.box.x - at.box.w - 14 : 0;
    return { k, box: shift(at.box), figure: shift(at.figure), pile: shift({ ...at.pile, x: at.pile.x - aside }), dy };
  };

  // Hands being counted out, one score after another.
  const busy = (extra as Counting | null | undefined) ?? null;
  const live = busy && busy.dealNo === v.dealNo && v.counts[busy.index] ? busy : null;
  const counted = v.counts.length > 0;
  const looked = local?.startsWith(`show:${v.dealNo}:`) ? Number(local.split(':')[2]) : null;
  const looking = v.phase === 'show' || v.phase === 'over' || live;
  const asked = v.showing && !live;
  const at = !counted ? null : looked !== null && v.counts[looked] && !live ? looked : live ? live.index : asked ? null : v.counts.length - 1;
  const open: Count | null = at === null ? null : v.counts[at];
  const steps = open ? (live ? open.steps.slice(0, live.steps) : open.steps) : [];

  // The pegboard and its pegs.
  const sides = [...new Set(v.seats.map((s) => v.sides[s]))];
  const tones = n === 4 ? PAIR_TONES : TONES;
  const scores = scoresAt(f, v, live);
  const pegs = pegboard(narrow ? { x: 4, y: 2, w: 412, h: sides.length === 3 ? 54 : 48 } : { x: 28, y: 22, w: 440, h: sides.length === 3 ? 134 : 116 }, sides.length, v.house.target);
  const sideName = (side: string) => (n === 4 ? side : name(side));
  items.push({ id: 'board', kind: 'board', x: pegs.x, y: pegs.y, w: pegs.w, h: pegs.h, label: `Pegboard to ${v.house.target}: ${sides.map((s) => `${sideName(s)} ${scores[s]}`).join(', ')}` });
  const r = narrow ? 4.6 : 7;
  sides.forEach((side, i) => {
    for (const back of [true, false]) {
      const [x, y] = pegs.hole(i, back ? Math.min(v.back[side], scores[side]) : scores[side]);
      items.push({ id: `peg:${side}:${back ? 'back' : 'front'}`, kind: 'peg', x: x - r, y: y - r, w: r * 2, h: r * 2, tone: tones[i], back, label: '' });
    }
  });

  const figures: FigureSpot[] = [];
  for (const seat of around) {
    const { k, box, figure, pile, dy } = seatAt(seat);
    const cards = v.handSizes[seat];
    const active = !f.outcome && f.activeSeats.includes(seat);
    const side = v.sides[seat];
    const facts = [`${n === 4 ? `${side} ` : ''}${plural(scores[side], 'point')}`, ...(k && cards ? [plural(cards, 'card')] : []), ...(seat === v.dealer ? ['dealer'] : []), ...(v.gone.includes(seat) ? ['said go'] : []), ...(v.phase === 'call' && v.called[seat] ? ['has answered'] : [])];
    items.push({ id: `seat:${seat}`, kind: 'seat', ...box, cards: k ? cards : 0, you: k === 0, active, label: `${name(seat)}: ${facts.join(', ')}` });
    figures.push({ seat, ...figure });
    const said = v.gone.includes(seat) ? '\u2002Go' : v.phase === 'call' && v.called[seat] ? '\u2002✓' : '';
    const colour = tones[sides.indexOf(side)];
    labels.push(...table.words(k, seat, `${shape(seat)} ${name(seat)}`, `${scores[side]}${said}`).map((l) => ({ ...l, y: l.y + dy, colour })));
    if (seat !== v.dealer) continue;
    const thrown = v.crib && at !== null && v.counts[at].crib ? 0 : v.showing?.crib && !live ? 0 : v.cribSize;
    items.push({ id: 'crib', kind: 'taken', ...pile, tricks: thrown, label: `${name(seat) === 'You' ? 'Your' : whose(name(seat))} crib: ${plural(thrown, 'card')}` });
    if (thrown || !v.starter) labels.push({ id: 'crib', x: pile.x + pile.w / 2, y: pile.y + pile.h + (narrow ? 9 : 14), text: 'Crib', size: narrow ? 13 : 16, look: 'badge' });
  }

  const places: Place[] = [];
  const finished = v.phase === 'over' && !live;
  const starterAt = narrow ? { x: 8, y: centre.y - card.h / 2 } : { x: 306, y: centre.y - card.h / 2 };
  const small = narrow ? { w: 50, h: 71 } : card;
  const staged = v.phase === 'discard' && mine ? parseStaged(local, v, pending, n === 2 ? 2 : 1) : [];
  const most = n === 2 ? 2 : 1;
  const slots = Array.from({ length: most }, (_, i) => ({ x: centre.x + (i - (most - 1) / 2) * (card.w + (narrow ? 14 : 26)) - card.w / 2, y: centre.y - card.h / 2, tilt: 0 }));

  // The deck, with the starter on it.
  if (!finished && !looking && !v.showing) {
    items.push({ id: 'deck', kind: 'deck', ...starterAt, ...card, label: v.starter ? '' : 'Deck' });
    if (v.starter) items.push({ id: 'starter', piece: `card:${v.starter}`, from: 'deck', kind: 'card', ...starterAt, y: starterAt.y - 5, ...card, card: v.starter, shade: false, won: false, label: `Starter: ${cardName(v.starter)}` });
  } else if (v.phase === 'show') {
    const move: Json = { kind: 'next' };
    items.push({ id: 'deck', kind: 'deck', ...(narrow ? { x: 340, y: 398 } : { x: 1000, y: 500 }), ...small, move, moveIndex: indexOf(f.legalMoves, move), selected: chosen?.kind === 'next', about: 'The next hand is dealt once everyone is ready.', label: 'Deal again', tag: 'Deal' });
  }

  if (finished) {
    const rows = [...sides].sort((a, b) => v.scores[b] - v.scores[a]).map((s) => ({ id: s, name: n === 4 ? s : `${shape(s)} ${name(s)}`, total: String(v.scores[s]), won: v.scores[s] >= v.house.target }));
    const sheet = scoreSheet({ ...table, centre }, rows, `Final scores: ${sides.map((s) => `${sideName(s)} ${v.scores[s]}`).join(', ')}`);
    items.push(sheet.item);
    labels.push(...sheet.labels);
  } else if (v.phase === 'discard') {
    if (mine) {
      places.push(...slots);
      labels.push({ id: 'to', x: centre.x, y: centre.y + card.h / 2 + (narrow ? 20 : 28), text: `${name(v.dealer) === 'You' ? 'Your' : whose(name(v.dealer))} crib`, size: narrow ? 18 : 24, look: 'strong' });
    }
  } else if (v.phase === 'play') {
    // Once the count starts again, the cards of the last one stay, dimmed, until the next is played.
    const over = v.from > 0 && v.from === v.pile.length;
    const start = over ? lastRun(v) : v.from;
    const run = v.pile.slice(start);
    const [from, room] = narrow ? [100, 312] : [446, 444];
    const step = run.length > 1 ? Math.min(narrow ? 44 : 62, (room - card.w) / (run.length - 1)) : 0;
    const left = from + (room - card.w - step * (run.length - 1)) / 2;
    run.forEach((p, i) =>
      items.push({
        id: `pile:${start + i}`,
        piece: `card:${p.card}`,
        from: `seat:${p.seat}`,
        to: `seat:${p.seat}`,
        kind: 'card',
        x: left + i * step,
        y: centre.y - card.h / 2 + (placeOf(p.seat) === 0 ? 6 : -6),
        ...card,
        tilt: ((start + i) * 37) % 7 - 3,
        card: p.card,
        shade: over,
        won: false,
        label: `${name(p.seat)} played ${cardName(p.card)}`,
      }),
    );
    if (!run.length) places.push({ x: from + (room - card.w) / 2, y: centre.y - card.h / 2, tilt: 0 });
    labels.push({ id: 'count', x: from + room / 2, y: centre.y - card.h / 2 - (narrow ? 24 : 34), text: String(v.count), size: narrow ? 28 : 40, look: 'strong' });
    // What the last card scored, for as long as it is the last card.
    const last = f.log.at(-1)?.events.filter((e) => e.type === 'cribbage.scored') ?? [];
    const words = last.flatMap((e) => (e.steps as Count['steps']).map((s) => `${stepName(s)} +${s.points}`)).join(' · ');
    if (words) labels.push({ id: 'made', x: from + room / 2, y: centre.y + card.h / 2 + (narrow ? 20 : 26), text: words, size: narrow ? 16 : 22, look: 'strong', colour: '#ffe9ae' });
  }

  // A hand on show: its four cards, then the starter.
  const four = open ? open.cards : asked ? (v.showing!.crib ? v.crib! : [...v.laid[v.showing!.seat]].sort((a, b) => order(a) - order(b))) : null;
  const owner = open ?? (asked ? v.showing! : null);
  if (!finished && four && owner && v.starter) {
    const step = narrow ? 82 : card.w + 12;
    const lit = live && steps.length ? new Set(steps.at(-1)!.cards) : new Set<string>();
    [...four, v.starter].forEach((c, i) => {
      const x = centre.x + (i - 2) * step - card.w / 2 + (i === 4 && !narrow ? 14 : 0);
      items.push({
        id: `shown:${c}`,
        piece: `card:${c}`,
        from: i === 4 ? 'deck' : owner.crib ? 'crib' : `seat:${owner.seat}`,
        to: i === 4 ? 'deck' : `seat:${owner.seat}`,
        kind: 'card',
        x,
        y: centre.y - card.h / 2 - (lit.has(c) ? (narrow ? 10 : 14) : 0),
        ...card,
        card: c,
        shade: false,
        won: lit.has(c),
        label: i === 4 ? `Starter: ${cardName(c)}` : cardName(c),
      });
    });
    labels.push({ id: 'whose', x: centre.x, y: centre.y - card.h / 2 - (narrow ? 26 : 34), text: `${name(owner.seat) === 'You' ? 'Your' : whose(name(owner.seat))} ${owner.crib ? 'crib' : 'hand'}`, size: narrow ? 18 : 24, look: 'strong' });
  }

  const asking = asked && mine && (v.phase === 'claim' || v.phase === 'call');
  if (asking) {
    // Every number a hand can be worth. When answering, only the claim itself or more.
    // On a phone held sideways a wide table is at half its size, so these are large enough for a finger there.
    const [across, size, gap, top, middle] = narrow ? [8, 48, 4, 482, centre.x] : [10, 91, 3, 420, 672];
    const from = v.phase === 'call' ? v.claim! : 0;
    for (let p = from; p <= 29; p++) {
      const i = p - from;
      const move: Json = { kind: v.phase, points: p };
      const box = { x: middle + ((i % across) - (across - 1) / 2) * (size + gap) - size / 2, y: top + Math.floor(i / across) * (size + gap) };
      const agree = v.phase === 'call' && p === v.claim;
      items.push({ id: `number:${p}`, kind: 'number', ...box, w: size, h: size, move, moveIndex: indexOf(f.legalMoves, move), selected: chosen?.kind === v.phase && chosen.points === p, raise: 0, label: v.phase === 'claim' ? `Claim ${p}` : agree ? `Agree with ${p}` : `Call ${p}`, data: { points: String(p) } });
      labels.push({ id: `number:${p}`, x: box.x + size / 2, y: box.y + size / 2, text: agree ? `✓ ${p}` : String(p), size: (agree ? 17 : 22) * (narrow ? 1 : 1.5), look: 'strong', colour: '#2a1c10' });
    }
  } else if (!finished && counted) {
    // One tab for each hand counted, then the scores of the one being looked at.
    const many = v.counts.length;
    const [w, h, gap, y] = narrow ? [Math.min(120, (W - 8 - (many - 1) * 4) / many), 48, 4, 484] : [many > 4 ? 146 : 168, 91, many > 4 ? 8 : 12, 420];
    v.counts.forEach((c, i) => {
      const x = centre.x + (i - (many - 1) / 2) * (w + gap) - w / 2;
      const known = !live || i < live.index ? c.points : i === live.index ? steps.reduce((t, s) => t + s.points, 0) : null;
      const title = narrow && many > 3 ? (c.crib ? 'Crib' : shape(c.seat)) : `${shape(c.seat)} ${c.crib ? 'Crib' : name(c.seat)}`;
      const fix = c.muggins ? `, ${name(c.muggins.seat)} took ${c.muggins.points}` : '';
      items.push({
        id: `tab:${i}`, kind: 'tab', x, y, w, h, selected: i === at, raise: 0,
        select: live ? undefined : `show:${v.dealNo}:${i}`,
        label: known === null ? '' : `${name(c.seat) === 'You' ? 'Your' : whose(name(c.seat))} ${c.crib ? 'crib' : 'hand'}: ${known}${!live && c.steps.length ? `, ${c.steps.map((s) => `${stepName(s)} ${s.points}`).join(', ')}` : ''}${fix}`,
      });
      const worth = known === null ? '–' : String(known);
      if (narrow) labels.push({ id: `tab:${i}`, x: x + 8, y: y + h / 2, text: title, size: 14, align: 'start', fit: w - 38 }, { id: `worth:${i}`, x: x + w - 8, y: y + h / 2, text: worth, size: 18, align: 'end', look: 'strong' });
      else labels.push({ id: `tab:${i}`, x: x + w / 2, y: y + 27, text: title, size: 19, fit: w - 24 }, { id: `worth:${i}`, x: x + w / 2, y: y + 62, text: worth, size: 32, look: 'strong' });
    });
    if (open) {
      const lines = steps.reduce<{ text: string; total: number }[]>((all, s) => [...all, { text: stepName(s), total: (all.at(-1)?.total ?? 0) + s.points }], []);
      if (!live && open.muggins) lines.push({ text: `${name(open.muggins.seat)}: muggins`, total: open.muggins.points });
      if (!live && !open.steps.length) lines.push({ text: 'Nothing', total: 0 });
      const rows = Math.max(3, Math.ceil(lines.length / 2));
      const [top, tall, wide] = narrow ? [548, 27, 196] : [540, 33, 250];
      lines.forEach((l, i) => {
        const two = lines.length > 3;
        const x = centre.x + (two ? (i < rows ? -wide - 6 : 6) : -wide / 2);
        const row = { y: top + (i % rows) * tall, size: narrow ? 17 : 23, look: live && i === lines.length - 1 ? ('strong' as const) : ('plain' as const) };
        labels.push({ id: `line:${i}`, x, text: l.text, align: 'start', ...row }, { id: `sum:${i}`, x: x + wide - 10, text: String(l.total), align: 'end', ...row, look: 'strong' });
      });
    }
  }

  // Your hand. Cards on their way to the crib lie on the table; the rest close up.
  const kept = v.hand.filter((c) => !staged.includes(c));
  const lay = table.hand(kept.length);
  const throwing = v.phase === 'discard' && mine;
  const playing = v.phase === 'play' && mine;
  const next = throwing ? slots[staged.length] : playing ? { x: (narrow ? 100 : 446) + ((narrow ? 312 : 444) - card.w) / 2, y: centre.y - card.h / 2, tilt: 0 } : undefined;
  if (next) items.push({ id: 'table', kind: 'zone', unseen: true, ...table.cloth(lay, next), label: '', dropTarget: true });
  const top = Math.min(...lay.map((l) => l.y), H - card.h);
  if (staged.length) items.push({ id: 'hand', kind: 'zone', unseen: true, x: 0, y: top - card.h * 0.3, w: W, h: H - top + card.h * 0.3, label: '', dropTarget: true });
  const inOrder = (a: string, b: string) => v.hand.indexOf(a) - v.hand.indexOf(b);
  if (!finished)
    for (const c of v.hand) {
      const slot = staged.indexOf(c);
      const spot = slot >= 0 ? slots[slot] : lay[kept.indexOf(c)];
      let move: Json | undefined;
      let select: string | undefined;
      let moveIndex: number | undefined;
      let verb = '';
      if (throwing) {
        const then = slot >= 0 ? staged.filter((x) => x !== c) : staged.length < most ? [...staged, c].sort(inOrder) : null;
        if (then) select = `${v.dealNo}:${then.join(',')}`;
        if (then?.length === most) move = { kind: 'discard', cards: then };
        if (slot < 0 && then) moveIndex = move ? indexOf(f.legalMoves, move) : f.legalMoves.length ? 0 : undefined;
        verb = slot >= 0 ? ', chosen for the crib' : then ? ', to the crib' : '';
      } else {
        move = { kind: 'play', card: c };
        moveIndex = indexOf(f.legalMoves, move);
        verb = moveIndex === undefined ? '' : `, play for ${v.count + value(c)}`;
      }
      const legal = moveIndex !== undefined;
      items.push({
        id: `hand:${c}`,
        piece: `card:${c}`,
        from: 'deck',
        to: slot >= 0 ? 'crib' : undefined,
        kind: 'card',
        ...spot,
        y: spot.y - (playing && legal ? 14 : 0),
        ...card,
        card: c,
        shade: playing && !legal,
        won: false,
        move,
        select,
        moveIndex,
        about: throwing ? 'The crib is a second hand for the dealer.' : `It adds ${value(c)} to the count, which can’t pass 31.`,
        draggable: throwing ? select !== undefined : playing,
        onto: [slot >= 0 ? 'hand' : 'table'],
        swing: true,
        selected: slot >= 0 || (chosen?.kind === 'play' && chosen.card === c),
        raise: slot >= 0 ? 5 : narrow ? 18 : 26,
        label: `${cardName(c)}${verb}`,
        data: { card: c },
      });
    }

  const crib = whose(name(v.dealer));
  const confirmLabel =
    chosen?.kind === 'discard' ? `Send to ${crib} crib`
    : chosen?.kind === 'play' ? `Play ${cardShort(chosen.card!)}`
    : chosen?.kind === 'claim' ? `Claim ${chosen.points}`
    : chosen?.kind === 'call' ? (chosen.points === v.claim ? `Agree with ${chosen.points}` : `Call ${chosen.points}`)
    : chosen?.kind === 'next' ? 'Deal again'
    : undefined;

  return {
    width: W,
    height: H,
    status: status(f, v, staged.length, most, live !== null),
    badge: `Deal ${v.dealNo + 1} · ${PHASE[v.phase]}`,
    confirmLabel,
    items,
    labels,
    figures,
    places,
    card,
    pegs,
    tones: sides.map((_, i) => tones[i]),
    shown: Object.fromEntries(sides.map((s) => [s, { score: scores[s], at: `seat:${v.seats.find((x) => v.sides[x] === s)}` }])),
  };
}

export { BOARD };
