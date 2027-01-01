// Gin rummy's semantic presentation model: your rival across the table, the stock and the discards, your own cards sorted as you like them, and the
// hands laid out in melds once somebody knocks. Both renderers (through art.ts) and the mirror read it.
import { SEAT_SHAPES, type Frame, type Json, type ToGame } from '@boardgamecommons/core';
import { cardName, cardShort, formatSeat, indexOf, type CardScene, type CardThing, type FigureSpot, type Item, type Label, type Place } from '@boardgamecommons/presentation';
import type { Move, View } from '../src/index.ts';
import { extensions, group, type Grouping } from '../src/melds.ts';
import { layout, spread, type Spread } from './layout.ts';
import { arranged, held, keep, NEXT, type Sort } from './order.ts';
import { plural } from './words.ts';

export type Thing =
  /** `join` is where the card stands in a meld in your hand, `left` and `right` being its ends, and `tone` tells it from the next meld. */
  | (Extract<CardThing, { kind: 'card' }> & { join?: 'left' | 'inner' | 'right'; tone?: number })
  | Exclude<CardThing, { kind: 'card' }>
  /** The cards nobody has. */
  | (Item & { kind: 'stock'; count: number })
  /** A brass plate to press: Knock, Pass or Count. `sort` is the smaller one by your hand. */
  | (Item & { kind: 'plate' })
  /** A meld on the table that takes the chosen card. */
  | (Item & { kind: 'meld' });

export interface GinScene extends CardScene<Thing> {
  /** Each player's score, for celebrating a change. */
  scores: Record<string, number>;
}

const SORT: Record<Sort, string> = { melds: 'Melds', rank: 'Rank', suit: 'Suit', own: 'Mine' };
const SORTED: Record<Sort, string> = { melds: 'in melds', rank: 'by rank', suit: 'by suit', own: 'as you laid them' };
const INK = '#2a1c10';

/** What the hand came to, as `Knock: Maya +12`. */
export function resultWords(f: Frame, v: View): string {
  const r = v.result!;
  if (r.how === 'void') return 'The stock ran out: nobody scores';
  return `${{ knock: 'Knock', gin: 'Gin', undercut: 'Undercut' }[r.how]}: ${formatSeat(f, r.winner!)} +${r.points}`;
}

function status(f: Frame, v: View): string {
  if (f.outcome) return `Game over: ${formatSeat(f, f.outcome.winners[0])} won.`;
  const mine = f.seat !== null && f.activeSeats.includes(f.seat);
  if (v.phase === 'show') return `${resultWords(f, v)}. ${mine ? 'Tap Deal.' : f.seat === null ? '' : 'Waiting for the other player…'}`.trim();
  const name = formatSeat(f, v.turn);
  if (!mine) return f.seat === null ? 'Watching.' : v.phase === 'layoff' ? `Waiting for ${name} to lay off…` : `Waiting for ${name}…`;
  const top = v.pile.at(-1);
  switch (v.phase) {
    case 'offer':
      return `Your turn: take the ${cardShort(top!)}, or pass.`;
    case 'draw':
      return f.legalMoves.length > 1 ? `Your turn: take the ${cardShort(top!)}, or draw.` : 'Your turn: draw from the stock.';
    case 'discard':
      return f.legalMoves.some((m) => (m as Move).kind === 'knock') ? 'Your turn: discard, or knock.' : 'Your turn: discard a card.';
    default:
      return 'Your turn: lay off cards, or count.';
  }
}

const PHASE: Record<View['phase'], string> = { offer: 'First card', draw: 'Play', discard: 'Play', layoff: 'Laying off', show: 'Count', over: 'Finished' };

export function model({ frame: f, pending: sent }: ToGame, narrow: boolean, local: string | null = null): GinScene {
  const v = f.view as unknown as View;
  const at = layout(narrow);
  const { table } = at;
  const { width: W, height: H, card } = table;
  const pending = sent as Move | null;
  const chosenCard = pending && 'card' in pending ? pending.card : undefined;
  const mine = f.seat !== null && f.activeSeats.includes(f.seat);
  const own = f.seat ?? v.seats[0];
  const rival = v.seats.find((s) => s !== own)!;
  const items: Thing[] = [];
  const labels: Label[] = [];
  const figures: FigureSpot[] = [];
  const legal = (move: Move) => indexOf(f.legalMoves, move as Json);
  const open = v.knock !== null || v.phase === 'show' || v.phase === 'over';
  const face = { kind: 'card' as const, shade: false, won: false, stuff: 'card' as const };

  for (const seat of [own, rival]) {
    const k = seat === own ? 0 : 2;
    const { box, figure } = table.seat(k);
    const down = k > 0 && !(v.result?.hands || v.knock?.seat === seat);
    const facts = [plural(v.scores[seat], 'point'), ...(k ? [plural(v.handSizes[seat], 'card')] : []), ...(seat === v.dealer ? ['dealer'] : []), ...(v.phase === 'show' && v.ready[seat] ? ['ready'] : [])];
    items.push({ id: `seat:${seat}`, kind: 'seat', ...box, cards: down ? v.handSizes[seat] : 0, you: k === 0, active: !f.outcome && f.activeSeats.includes(seat), label: `${formatSeat(f, seat)}: ${facts.join(', ')}` });
    figures.push({ seat, ...figure });
    labels.push(...table.words(k, seat, `${SEAT_SHAPES[v.seats.indexOf(seat)]} ${formatSeat(f, seat)}`, String(v.scores[seat])));
  }

  const h = held(local);
  const turnKey = `${v.handNo}.${v.turns.length}`;
  const places: Place[] = [];
  const playing = mine && !open;
  const discarding = playing && v.phase === 'discard';
  const laying = mine && v.phase === 'layoff';
  const pressed = h.at === turnKey && v.hand.includes(h.chosen) ? h.chosen : undefined;
  const lifted = h.lifted && pending === null ? pressed : undefined;
  const chosen = chosenCard && v.hand.includes(chosenCard) ? chosenCard : pressed;
  const sorted = arranged(v.hand, h, v.handNo);
  const showOwn = !(open && (v.result?.hands || v.knock?.seat === own));
  const lay = table.hand(f.seat === null ? v.handSizes[own] : sorted.length);
  const top = Math.min(...lay.map((l) => l.y), H - card.h);

  if (!open) {
    places.push({ x: at.pile.x, y: at.pile.y, tilt: 0 });
    // The card a hand would draw lies under the stock, so that a press finds the stock.
    const draw: Json = { kind: 'draw' };
    const mayDraw = playing ? legal({ kind: 'draw' }) : undefined;
    const drawing = playing && (v.phase === 'draw' || v.phase === 'offer');
    if (mayDraw !== undefined) items.push({ id: 'drawn', kind: 'seat', unseen: true, ...at.stock, cards: 0, you: false, active: false, label: '', draggable: true, onto: ['hand'], swing: true });
    if (drawing) items.push({ id: 'hand', kind: 'zone', unseen: true, x: 0, y: top - card.h * 0.2, w: W, h: H - top + card.h * 0.2, label: '', dropTarget: true, rest: { ...table.hand(v.hand.length + 1).at(-1)!, ...card } });
    items.push({
      id: 'stock', kind: 'stock', ...at.stock, count: v.stock, stuff: 'card', label: `Stock: ${plural(v.stock, 'card')}`, raise: 6,
      ...(f.seat !== null && { move: draw, moveIndex: mayDraw, selected: pending?.kind === 'draw', about: 'The hand ends with nobody scoring once two cards are left.' }),
      ...(mayDraw !== undefined && { brings: 'drawn' }),
    });
    labels.push({ id: 'stock', x: at.stock.x + card.w / 2, y: at.stock.y + card.h + (narrow ? 14 : 20), text: String(v.stock), size: narrow ? 15 : 20, look: 'badge' });

    // The top two discards: the next one shows as the top is taken.
    const thrown = v.pile.slice(-2);
    const last = v.turns.findLast((t) => t.threw)?.seat;
    thrown.forEach((c, i) => {
      const isTop = i === thrown.length - 1;
      const move: Json = { kind: 'take' };
      const n = v.pile.length - thrown.length + i;
      items.push({
        ...face, id: `pile:${c}`, piece: `card:${c}`, from: isTop && last ? `seat:${last}` : 'stock', to: `seat:${v.turn}`, ...at.pile, tilt: n ? ((n * 47) % 9) - 4 : 0, card: c,
        label: isTop ? `Discards: ${cardName(c)} on top${playing && legal({ kind: 'take' }) !== undefined ? ', take it' : ''}` : '',
        ...(isTop && f.seat !== null && !discarding && { move, moveIndex: legal({ kind: 'take' }), selected: pending?.kind === 'take', about: 'You then discard another card, so your rival knows you hold this one.', raise: narrow ? 12 : 16, ...(playing && { draggable: true, onto: ['hand'], swing: true }) }),
      });
    });

    if (playing && v.phase === 'offer') {
      items.push({ id: 'pass', kind: 'plate', ...at.plate, move: { kind: 'pass' }, moveIndex: legal({ kind: 'pass' }), selected: pending?.kind === 'pass', raise: 0, stuff: 'wood', label: 'Pass' });
      labels.push(plateWords('pass', 'Pass', at.plate));
    } else if (v.phase !== 'offer') {
      // With a card chosen the plate knocks with that one, and otherwise with the best there is.
      const without = (c: string) => group(v.hand.filter((x) => x !== c), v.pile).deadwood;
      const best = discarding ? v.hand.filter((c) => c !== v.taken).reduce((a, b) => (without(b) < without(a) ? b : a)) : undefined;
      const card_ = discarding ? (chosen !== undefined && chosen !== v.taken ? chosen : best!) : undefined;
      const left = card_ === undefined ? undefined : without(card_);
      const word = left === 0 ? 'Gin' : 'Knock';
      const move: Move | undefined = card_ === undefined ? undefined : { kind: 'knock', card: card_ };
      items.push({
        id: 'knock', kind: 'plate', ...at.plate, raise: 0, stuff: 'wood',
        label: move ? `${word} with ${cardShortName(card_!)}, leaving ${plural(left!, 'point')}` : `Knock with ${v.limit} or less`,
        about: 'It discards the card and lays the rest of your hand down.',
        ...(move && { move: move as Json, moveIndex: legal(move), selected: pending?.kind === 'knock' }),
      });
      labels.push(plateWords('knock', v.limit === 10 ? word : `${word} · ${v.limit}`, at.plate));
    }
    if (f.seat !== null) labels.push({ id: 'deadwood', ...at.under, text: `Deadwood ${group(v.hand).deadwood}`, size: narrow ? 14 : 20, within: narrow ? { w: 150, h: 26 } : { w: 240, h: 40 }, look: 'plain' });

    if (discarding) {
      // A card is knocked with by letting go of it over the plate or near it.
      const [knock, { x, y, w, h: tall }]: [Move | undefined, typeof at.plate] = [lifted !== undefined ? { kind: 'knock', card: lifted } : undefined, at.plate];
      items.push({ id: 'knock:zone', kind: 'zone', unseen: true, x: x - 10, y: y - 40, w: w + 20, h: tall + 80, rest: { ...at.plate }, label: knock ? `Knock, discarding ${cardShortName(lifted!)}` : '', dropTarget: true, ...(knock && { move: knock as Json, moveIndex: legal(knock) }) });
      // Anywhere above your hand counts as the discards, so a card needs only a short pull. It holds the move while a card is in the hand.
      const move: Move | undefined = lifted !== undefined ? { kind: 'discard', card: lifted } : undefined;
      items.push({ id: 'discard', kind: 'zone', unseen: true, ...table.cloth(lay, at.pile as unknown as Place), label: move ? `Discard ${cardShortName(lifted!)}` : '', dropTarget: true, ...(move && { move: move as Json, moveIndex: legal(move) }) });
    }
  }

  // Hands laid out in melds: the knocker's from the knock on, and both once they have been counted.
  const lie = (seat: string, g: Grouping, where: Spread, targets: boolean) => {
    const groups = [...g.melds, ...(g.loose.length ? [g.loose] : [])];
    const s = spread(groups.map((c) => c.length), where);
    groups.forEach((cards, i) => {
      const meld = i < g.melds.length;
      cards.forEach((c, n) => {
        const off = v.laid.includes(c);
        items.push({ ...face, id: `open:${c}`, piece: `card:${c}`, from: `seat:${off ? other(seat) : seat}`, to: 'stock', ...s.cards[i][n], ...where.card, card: c, won: off, shade: !meld, label: `${formatSeat(f, off ? other(seat) : seat)} ${off ? 'laid off' : 'had'} ${cardName(c)}${meld ? '' : ', deadwood'}` });
      });
      if (!targets || !meld) return;
      const fits = chosen !== undefined && extensions(cards).includes(chosen);
      const move: Move | undefined = fits ? { kind: 'lay', card: chosen!, meld: i } : undefined;
      const box = s.boxes[i];
      const end = v.hand.find((c) => extensions(cards).includes(c));
      items.push({
        id: `meld:${i}`, kind: 'meld', ...box, raise: 0, dropTarget: true, rest: { x: box.x + box.w - where.card.w + (end ? where.step : 0), y: box.y, ...where.card },
        label: move ? `Lay ${cardShortName(chosen!)} on ${cards.map(cardShort).join(' ')}` : `Meld: ${cards.map(cardShort).join(' ')}`,
        ...(move && { move: move as Json, moveIndex: legal(move), selected: pending?.kind === 'lay' && pending.meld === i }),
      });
    });
    return s;
  };
  const other = (seat: string) => (seat === own ? rival : own);
  if (open) {
    const hands = v.result?.hands ?? (v.knock ? { [v.knock.seat]: v.knock } : {});
    for (const seat of [rival, own]) if (hands[seat]) lie(seat, hands[seat], seat === own ? at.open.mine : at.open.theirs, laying && seat === rival);
    if (v.phase === 'layoff') {
      const { seat, deadwood } = v.knock!;
      labels.push({ id: 'result', ...at.middle, text: `${formatSeat(f, seat)} knocked with ${deadwood}`, size: narrow ? 17 : 26, within: narrow ? { w: 210, h: 34 } : { w: 560, h: 56 }, look: 'strong' });
      if (mine) {
        const plate = { ...at.plate, x: at.deal.x + at.deal.w / 2 - at.plate.w / 2, y: at.deal.y + (narrow ? 8 : 20) };
        items.push({ id: 'done', kind: 'plate', ...plate, move: { kind: 'done' }, moveIndex: legal({ kind: 'done' }), selected: pending?.kind === 'done', raise: 0, stuff: 'wood', about: 'Your hand is laid down and the two are compared.', label: `Count, with ${plural(group(v.hand).deadwood, 'point')} of deadwood` });
        labels.push(plateWords('done', 'Count', plate));
      }
    } else if (v.result) {
      const r = v.result;
      labels.push({ id: 'result', x: at.middle.x, y: at.middle.y - (narrow ? 12 : 18), text: r.how === 'void' ? 'Stock ran out' : resultWords(f, v), size: narrow ? 18 : 30, within: narrow ? { w: 262, h: 26 } : { w: 640, h: 44 }, look: 'strong' });
      const sum = r.hands ? `Deadwood ${r.hands[rival].deadwood} and ${r.hands[own].deadwood}${r.bonus ? `, bonus ${r.bonus}` : ''}` : 'Nobody scores';
      labels.push({ id: 'sum', x: at.middle.x, y: at.middle.y + (narrow ? 12 : 20), text: sum, size: narrow ? 14 : 20, within: narrow ? { w: 262, h: 22 } : { w: 640, h: 36 }, look: 'plain' });
      const scores = v.seats.map((seat) => `${formatSeat(f, seat)} ${v.scores[seat]}`).join(', ');
      items.push({ id: 'facts', kind: 'zone', unseen: true, x: at.middle.x, y: at.middle.y, w: 1, h: 1, label: `${resultWords(f, v)}. ${sum}. ${v.phase === 'over' ? 'Final scores' : 'Scores'}: ${scores}` });
      if (v.phase === 'show') {
        const move: Json = { kind: 'next' };
        items.push({ id: 'stock', kind: 'stock', ...at.deal, count: 52, stuff: 'card', label: 'Deal the next hand', raise: 6, ...(mine && { move, moveIndex: legal({ kind: 'next' }), selected: pending?.kind === 'next', about: 'The next hand is dealt once both players are ready.' }) });
        if (mine) labels.push({ id: 'deal', x: at.deal.x + at.deal.w / 2, y: at.deal.y + at.deal.h / 2, text: 'Deal', size: narrow ? 17 : 26, within: { w: at.deal.w - 4, h: at.deal.h * 0.5 }, look: 'badge' });
      }
    }
  }

  // Your hand. You may lay it in any order, at any time.
  if (showOwn && f.seat !== null) {
    const drew = playing && v.phase === 'discard' ? (v.taken ?? f.log.at(-1)?.events.find((e) => e.type === 'gin-rummy.drew')?.card) : undefined;
    const gaps = sorted.map((_, i) => `gap:${i}`);
    const rest = sorted.map((s) => s.card).filter((c) => c !== lifted);
    const cancelLift = keep({ ...h, chosen: '', at: '', lifted: false });
    sorted.forEach(({ card: c, meld }, i) => {
      const [select, lifts] = [false, true].map((up) => keep({ ...h, chosen: c, at: turnKey, lifted: up }));
      const melds = laying ? v.knock!.melds.flatMap((m, n) => (extensions(m).includes(c) ? [n] : [])) : [];
      const move: Move | undefined = discarding ? { kind: 'discard', card: c } : laying ? { kind: 'lay', card: c, meld: melds[0] ?? 0 } : undefined;
      const moveIndex = move && legal(move);
      const near = (n: number) => sorted[n]?.meld === meld;
      const holding = lifted === c;
      const action = lifted
        ? (holding ? { select: cancelLift } : {})
        : move
          ? { move: move as Json, moveIndex, select }
          : { select: lifts };
      items.push({
        ...face, id: `hand:${c}`, piece: `card:${c}`, from: 'stock', to: 'stock', ...lay[i], ...card, y: lay[i].y - (c === drew || melds.length ? (narrow ? 8 : 16) : 0),
        card: c, shade: laying && !melds.length,
        ...(meld >= 0 && !laying && { join: !near(i - 1) ? ('left' as const) : near(i + 1) ? ('inner' as const) : ('right' as const), tone: meld % 2 }),
        ...action,
        lifts,
        about: discarding ? 'Your rival may take it.' : 'A card fits a set of its rank, or either end of a run.',
        draggable: true,
        onto: [...(discarding && moveIndex !== undefined ? ['knock:zone', 'discard'] : melds.map((n) => `meld:${n}`)), ...gaps],
        swing: true,
        selected: lifted ? holding : mine && chosenCard === c,
        raise: narrow ? 16 : 24,
        label: `${cardName(c)}${c === drew ? (v.taken ? ', just taken' : ', just drawn') : ''}${meld >= 0 ? ', in a meld' : ''}${holding ? ', lifted to move, press to cancel' : lifted || moveIndex === undefined ? '' : discarding ? ', discard' : ', lay off'}`,
        data: { card: c },
      });
    });
    // After the cards, at their own height, so single-pointer taps and arrow keys hit each gap directly when a card is lifted.
    sorted.forEach((s, i) => {
      const own_ = lifted && [...rest.slice(0, i), lifted, ...rest.slice(i)];
      items.push({
        id: gaps[i], kind: 'zone', unseen: true, x: lay[i].x, y: lay[i].y, ...card, label: lifted ? `Move ${cardShortName(lifted)} to place ${i + 1}` : '', dropTarget: true,
        ...(own_ && s.card !== lifted && { select: keep({ sort: 'own', chosen: '', at: '', lifted: false, hand: v.handNo, own: own_ }) }),
      });
    });
    if ((discarding || laying) && chosen && !lifted) {
      items.push({ id: 'reorder', kind: 'plate', ...at.reorder, raise: 0, stuff: 'wood', select: keep({ ...h, chosen, at: turnKey, lifted: true }), label: `Move ${cardShortName(chosen)} in your hand` });
      labels.push({ id: 'reorder', x: at.reorder.x + at.reorder.w / 2, y: at.reorder.y + at.reorder.h / 2, text: 'Move', size: narrow ? 16 : 24, within: { w: at.reorder.w - 10, h: at.reorder.h * 0.7 }, look: 'strong', colour: INK });
    }
    const sort = NEXT[h.sort === 'own' && h.hand !== v.handNo ? 'melds' : h.sort];
    const now = h.sort === 'own' && h.hand !== v.handNo ? 'melds' : h.sort;
    items.push({ id: 'sort', kind: 'plate', ...at.sort, raise: 0, stuff: 'wood', select: keep({ ...h, sort, chosen: '', at: '', lifted: false }), label: `${SORT[now]}: your cards lie ${SORTED[now]}. Sort ${SORTED[sort]}` });
    labels.push({ id: 'sort', x: at.sort.x + at.sort.w / 2, y: at.sort.y + at.sort.h / 2, text: SORT[now], size: narrow ? 16 : 24, within: { w: at.sort.w - 10, h: at.sort.h * 0.7 }, look: 'strong', colour: INK });
  } else if (showOwn) lay.forEach((l, i) => items.push({ id: `back:${i}`, kind: 'taken', ...l, ...card, tricks: 1, label: '' }));

  const confirmLabel =
    pending?.kind === 'take' ? `Take ${cardShort(v.pile.at(-1)!)}`
    : pending?.kind === 'draw' ? 'Draw a card'
    : pending?.kind === 'pass' ? 'Pass'
    : pending?.kind === 'discard' ? `Discard ${cardShort(pending.card)}`
    : pending?.kind === 'knock' ? `${group(v.hand.filter((c) => c !== pending.card)).deadwood ? 'Knock' : 'Go gin'} with ${cardShort(pending.card)}`
    : pending?.kind === 'lay' ? `Lay off ${cardShort(pending.card)}`
    : pending?.kind === 'done' ? 'Count the hands'
    : pending?.kind === 'next' ? 'Deal'
    : undefined;

  return { width: W, height: H, status: status(f, v), badge: `Hand ${v.handNo + 1} · ${PHASE[v.phase]}`, confirmLabel, items, labels, figures, places, card, scores: v.scores };
}

const cardShortName = (card: string) => `the ${cardName(card)}`;
const plateWords = (id: string, text: string, box: { x: number; y: number; w: number; h: number }): Label => ({ id, x: box.x + box.w / 2, y: box.y + box.h / 2, text, size: box.h * 0.36, within: { w: box.w - 14, h: box.h * 0.72 }, look: 'strong', colour: INK });
