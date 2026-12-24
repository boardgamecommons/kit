// Spades' semantic presentation model: three players round the table with fans of cards, the bids or the trick in the middle, both pairs' scores
// and your hand. Both renderers (through art.ts) and the mirror read it.
import { SEAT_SHAPES, type Frame, type Json, type ToGame } from '@boardgamecommons/core';
import { cardName, cardShort, cardSuit, cardTable, formatSeat, indexOf, scoreSheet, SUIT_WORD, trickItems, type CardScene, type CardThing, type FigureSpot, type Item, type Label } from '@boardgamecommons/presentation';
import type { View } from '../src/index.ts';
import { TEAMS } from '../src/score.ts';

export type Pair = (typeof TEAMS)[number];
export type Thing =
  | CardThing
  /** A number you may bid. */
  | (Item & { kind: 'bid'; tricks: number })
  /** A pair's plate. A stud lights for each bag; -1 where this table counts none. */
  | (Item & { kind: 'pair'; pair: Pair; bags: number });
export interface SpadesScene extends CardScene<Thing> {
  holding: boolean;
  /** Who took the trick being shown. */
  taken: string | null;
  /** What the last hand was worth to each pair, and which hand that was. */
  scored: { hand: number; points: Record<Pair, number> } | null;
}

export const PAIR_INK: Record<Pair, string> = { Gold: '#ffd98a', Silver: '#dfe7ee' };

const signed = (n: number) => `${n < 0 ? '−' : '+'}${Math.abs(n)}`;
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
/** A score may be below nothing. */
const score = (n: number) => String(n).replace('-', '−');

function status(f: Frame, v: View): string {
  if (f.outcome) return `Game over: ${f.outcome.winners.map((w) => formatSeat(f, w)).join(' and ')} won.`;
  if (f.seat === null || !f.activeSeats.includes(f.seat)) return v.turn ? `Waiting for ${formatSeat(f, v.turn)}…` : 'Watching.';
  if (v.phase === 'bid') return 'Your turn: make a bid.';
  return v.trick.length ? `Your turn: follow ${SUIT_WORD[cardSuit(v.trick[0].card)]} if you can.` : 'Your turn: lead a card.';
}

function badge(v: View): string {
  const now = v.phase === 'bid' ? 'Bidding' : v.phase === 'over' ? 'Finished' : `Trick ${Math.min(v.tricksDone + 1, 13)}/13${v.broken ? ' · ♠' : ''}`;
  return `Hand ${v.handNo + 1} · ${now}`;
}

const bidWord = (n: number) => (n ? String(n) : 'Nil');

export function model({ frame: f, pending }: ToGame, narrow: boolean, _local: string | null = null, extra?: unknown): SpadesScene {
  const v = f.view as unknown as View;
  const holding = Boolean(extra) && v.phase === 'play' && v.lastTrick !== null;
  const table = cardTable(narrow);
  const { width: W, card, centre } = table;
  const items: Thing[] = [];
  const labels: Label[] = [];
  const me = f.seat ? Math.max(0, v.seats.indexOf(f.seat)) : 0;
  // Clockwise from you: you, then west, your partner, and east.
  const around = [0, 1, 2, 3].map((k) => v.seats[(me + k) % 4]);
  const pairOf = (seat: string): Pair => TEAMS[v.seats.indexOf(seat) % 2];
  const mine = f.seat !== null && f.activeSeats.includes(f.seat);
  const chosen = pending as { kind?: string; card?: string; tricks?: number } | null;

  // Your own pair is always on the left.
  const plate = narrow ? { w: 150, h: 42, y: 2 } : { w: 236, h: 84, y: 28 };
  [pairOf(around[0]), pairOf(around[1])].forEach((pair, i) => {
    const x = i ? W - plate.w - (narrow ? 4 : 28) : narrow ? 4 : 28;
    const total = v.scores[pair];
    const bags = v.house.bags ? v.bags[pair] : -1;
    const seats = v.seats.filter((s) => pairOf(s) === pair);
    const bid = v.phase === 'play' ? `, bid ${seats.reduce((n, s) => n + (v.bids[s] ?? 0), 0)}, took ${seats.reduce((n, s) => n + v.taken[s], 0)}` : '';
    items.push({ id: `pair:${pair}`, kind: 'pair', ...plate, x, pair, bags, label: `${pair}, ${seats.map((s) => formatSeat(f, s)).join(' and ')}: ${plural(total, 'point')}${bags < 0 ? '' : `, ${plural(bags, 'bag')}`}${bid}` });
    const y = plate.y + (bags < 0 ? plate.h * 0.52 : plate.h * 0.37);
    labels.push(
      { id: `plate:${pair}`, x: x + (narrow ? 18 : 26), y, text: pair, size: narrow ? 15 : 22, align: 'start', colour: PAIR_INK[pair] },
      { id: `points:${pair}`, x: x + plate.w - (narrow ? 10 : 18), y, text: score(total), size: narrow ? 20 : 34, align: 'end', look: 'strong' },
    );
  });

  const figures: FigureSpot[] = [];
  around.forEach((seat, k) => {
    const name = formatSeat(f, seat);
    const [bid, taken, cards] = [v.bids[seat], v.taken[seat] - (holding && v.lastTrick!.winner === seat ? 1 : 0), v.handSizes[seat]];
    const at = table.seat(k);
    const active = !f.outcome && f.activeSeats.includes(seat);
    const said = bid === null ? 'no bid yet' : `bid ${bid || 'nil'}${v.phase === 'bid' ? '' : `, took ${taken}`}`;
    items.push({ id: `seat:${seat}`, kind: 'seat', ...at.box, cards: k === 0 ? 0 : cards, you: k === 0, active, label: `${name}, ${pairOf(seat)}: ${v.phase === 'over' ? 'finished' : said}${k && v.phase === 'play' ? `, ${plural(cards, 'card')}` : ''}` });
    figures.push({ seat, ...at.figure });
    items.push({ id: `taken:${seat}`, kind: 'taken', ...at.pile, tricks: v.phase === 'over' ? 0 : taken, label: taken && v.phase === 'play' ? `${name} took ${plural(taken, 'trick')}` : '' });
    const shape = SEAT_SHAPES[v.seats.indexOf(seat) % SEAT_SHAPES.length];
    const count = v.phase === 'over' ? '' : bid === null ? '–' : v.phase === 'bid' ? bidWord(bid) : `${taken}/${bidWord(bid)}`;
    labels.push(...table.words(k, seat, `${shape} ${name}`, count).map((l) => ({ ...l, colour: PAIR_INK[pairOf(seat)] })));
  });

  if (v.phase === 'over') {
    const rows = [...TEAMS].sort((a, b) => v.scores[b] - v.scores[a]).map((t) => ({ id: t, name: t, total: score(v.scores[t]), won: Boolean(f.outcome?.winners.some((w) => pairOf(w) === t)) }));
    const sheet = scoreSheet(table, rows, `Final scores: ${rows.map((r) => `${r.name} ${r.total}`).join(', ')}`);
    items.push(sheet.item);
    labels.push(...sheet.labels);
  } else if (v.phase === 'bid' && f.seat !== null && v.bids[f.seat] === null) {
    // One tile for each bid, in two rows. They stay until you have bid, so you can think while the others do.
    const [size, gap] = narrow ? [52, 6] : [66, 12];
    const least = v.house.nil ? 0 : 1;
    for (let n = least; n <= 13; n++) {
      const [row, col] = [Math.floor((n - least) / 7), (n - least) % 7];
      const across = Math.min(7, 14 - least - row * 7);
      const at = { x: centre.x + (col - (across - 1) / 2) * (size + gap) - size / 2, y: centre.y + (row ? gap / 2 : -gap / 2 - size) + (narrow ? 6 : 20) };
      const move: Json = { kind: 'bid', tricks: n };
      const selected = chosen?.kind === 'bid' && chosen.tricks === n;
      items.push({
        id: `bid:${n}`,
        kind: 'bid',
        ...at,
        w: size,
        h: size,
        tricks: n,
        move,
        moveIndex: indexOf(f.legalMoves, move),
        about: n ? 'Your pair scores ten for each trick it bids, if it takes them all.' : 'Nil is a promise to take no tricks, for 100 points either way.',
        selected,
        raise: 0,
        draggable: mine,
        onto: [`seat:${around[0]}`],
        to: `seat:${around[0]}`,
        label: `Bid ${n || 'nil'}`,
        data: { bid: String(n) },
      });
      labels.push({ id: `bid:${n}`, x: at.x + size / 2, y: at.y + size / 2, text: bidWord(n), size: narrow ? (n ? 24 : 18) : n ? 32 : 24, look: 'strong', colour: '#2a1c10' });
    }
    if (mine) items.find((i) => i.id === `seat:${around[0]}`)!.dropTarget = true;
  } else if (v.phase === 'play') {
    items.push(...trickItems(f, table, around, holding ? v.lastTrick!.cards : v.trick, holding ? v.lastTrick!.winner : null));
  }

  const lay = table.hand(v.hand.length);
  const playing = v.phase === 'play' && mine && !holding;
  if (playing) items.push({ id: 'table', kind: 'zone', unseen: true, ...table.cloth(lay, table.spots[0]), label: '', dropTarget: true });
  v.hand.forEach((c, i) => {
    const move: Json = { kind: 'play', card: c };
    const moveIndex = indexOf(f.legalMoves, move);
    const legal = moveIndex !== undefined;
    items.push({
      id: `hand:${c}`,
      piece: `card:${c}`,
      from: `seat:${around[2]}`,
      kind: 'card',
      ...lay[i],
      // The cards you may play stand up from the rest.
      y: lay[i].y - (playing && legal ? 14 : 0),
      ...card,
      card: c,
      shade: playing && !legal,
      won: false,
      move,
      moveIndex,
      about: cardSuit(c) === 'S' ? 'A spade beats every card of another suit.' : 'The highest card of the suit led takes the trick, unless a spade is played.',
      draggable: playing,
      onto: ['table'],
      swing: true,
      selected: chosen?.kind === 'play' && chosen.card === c,
      raise: narrow ? 18 : 26,
      label: `${cardName(c)}${legal ? ', play' : ''}`,
      data: { card: c },
    });
  });

  return {
    width: W,
    height: table.height,
    status: status(f, v),
    badge: badge(v),
    confirmLabel: chosen?.kind === 'bid' ? `Bid ${chosen.tricks || 'nil'}` : chosen?.card ? `Play ${cardShort(chosen.card)}` : undefined,
    holding,
    items,
    labels,
    figures,
    places: v.phase === 'play' ? table.spots : [],
    card,
    taken: holding ? v.lastTrick!.winner : null,
    scored: v.lastHand && { hand: v.phase === 'over' ? v.handNo + 1 : v.handNo, points: { Gold: v.lastHand.Gold.points, Silver: v.lastHand.Silver.points } },
  };
}

export { signed };

/** The last trick in words, for screen readers. */
export function lastTrickWords(f: Frame): string | null {
  const last = (f.view as unknown as View).lastTrick;
  return last && `Last trick: ${formatSeat(f, last.winner)} won ${last.cards.map((c) => cardShort(c.card)).join(' ')}`;
}
