// Oh Hell's semantic presentation model: up to six players round the table with fans of cards, what each has bid and taken, the card that names
// trumps, the bids or the trick in the middle, and your hand. Both renderers (through art.ts) and the mirror read it.
import { SEAT_SHAPES, type Frame, type Json, type ToGame } from '@boardgamecommons/core';
import { cardName, cardShort, cardSuit, cardTable, formatSeat, indexOf, scoreSheet, SUIT_WORD, trickItems, type CardScene, type CardTableOptions, type CardThing, type FigureSpot, type Item, type Label } from '@boardgamecommons/presentation';
import type { LastTrick, View } from '../src/index.ts';
import type { Hold } from './hold.ts';

export type Thing =
  | CardThing
  /** A number you may bid. `barred` is the one the dealer may not. */
  | (Item & { kind: 'bid'; barred: boolean })
  /** What a player has bid and taken. */
  | (Item & { kind: 'said'; state: 'open' | 'exact' | 'missed' });
export interface OhHellScene extends CardScene<Thing> {
  holding: boolean;
  /** Who took the trick being shown. */
  taken: string | null;
  /** What each player made of the hand being shown, once it is over. */
  scored: Record<string, number> | null;
}

const SIGN: Record<string, string> = { C: '♣', D: '♦', S: '♠', H: '♥' };
const INK = '#2a1c10';
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
/** A score may be below nothing. */
const score = (n: number) => String(n).replace('-', '−');

/** The hand that has just ended, from the log: the view already has the next one. */
function ended(f: Frame): { trick: LastTrick; turned: string } | null {
  let cards: LastTrick['cards'] = [];
  let found: { trick: LastTrick; turned: string } | null = null;
  let winner = '';
  let trick: LastTrick['cards'] = [];
  for (const e of f.log)
    for (const ev of e.events) {
      if (ev.type === 'oh-hell.play') cards = [...cards, { seat: String(ev.seat), card: String(ev.card) }];
      if (ev.type === 'oh-hell.trick-won') [winner, trick, cards] = [String(ev.seat), cards, []];
      if (ev.type === 'oh-hell.hand-scored') found = { trick: { cards: trick, winner }, turned: String(ev.turned) };
    }
  return found;
}

function status(f: Frame, v: View, past: boolean): string {
  if (past && v.lastHand) {
    const { bids, taken, points } = v.lastHand;
    if (f.seat !== null) return bids[f.seat] === taken[f.seat] ? `Exactly right: ${points[f.seat]} points.` : `You bid ${bids[f.seat]} and took ${taken[f.seat]}.`;
    return `Exactly right: ${v.seats.filter((s) => bids[s] === taken[s]).length} of ${v.seats.length}.`;
  }
  if (f.outcome) return `Game over: ${f.outcome.winners.map((w) => formatSeat(f, w)).join(' and ')} won.`;
  if (f.seat === null || !f.activeSeats.includes(f.seat)) return v.turn ? `Waiting for ${formatSeat(f, v.turn)}…` : 'Watching.';
  if (v.phase === 'bid') return v.barred === null ? 'Your turn: bid your tricks.' : `Your turn: bid any number but ${v.barred}.`;
  return v.trick.length ? `Your turn: follow ${SUIT_WORD[cardSuit(v.trick[0].card)]} if you can.` : 'Your turn: lead a card.';
}

export function model({ frame: f, pending }: ToGame, narrow: boolean, _local: string | null = null, extra?: unknown): OhHellScene {
  const v = f.view as unknown as View;
  const n = v.seats.length;
  const hold = (extra ?? null) as Hold;
  // For a moment after a hand the table still shows it, and the next one waits.
  const past = hold === 'hand' && v.lastHand ? ended(f) : null;
  const last = v.lastHand;
  const holding = past !== null || (hold === 'trick' && v.phase === 'play' && v.lastTrick !== null);
  const shown = past?.trick ?? (holding ? v.lastTrick : null);
  const table = cardTable(narrow, { players: n as CardTableOptions['players'] });
  const { card, played, centre } = table;
  const items: Thing[] = [];
  const labels: Label[] = [];
  const figures: FigureSpot[] = [];
  const me = f.seat ? Math.max(0, v.seats.indexOf(f.seat)) : 0;
  // Clockwise from you.
  const around = v.seats.map((_, k) => v.seats[(me + k) % n]);
  const mine = f.seat !== null && f.activeSeats.includes(f.seat) && !holding;
  const chosen = pending as { kind?: string; card?: string; tricks?: number } | null;
  const over = v.phase === 'over' && !past;
  const bidding = v.phase === 'bid' && !past;

  around.forEach((seat, k) => {
    const name = formatSeat(f, seat);
    const bid = past ? last!.bids[seat] : v.bids[seat];
    // The trick being shown is not on its pile yet.
    const taken = past ? last!.taken[seat] : v.taken[seat] - (holding && shown!.winner === seat ? 1 : 0);
    const cards = past ? 0 : v.handSizes[seat];
    const at = table.seat(k);
    const said = bid === null ? 'no bid yet' : `bid ${bid}${bidding ? '' : `, took ${taken}`}`;
    const role = !over && !past && seat === v.dealer ? ', dealer' : '';
    items.push({
      id: `seat:${seat}`, kind: 'seat', ...at.box, cards: k ? cards : 0, you: k === 0, active: !holding && !f.outcome && f.activeSeats.includes(seat),
      label: `${name}${role}: ${plural(v.scores[seat], 'point')}${over ? '' : `, ${said}`}${k && !over && !past ? `, ${plural(cards, 'card')}` : ''}`,
      // A bid let go on your plate goes to its own place beside it.
      ...(bidding && mine && k === 0 && { dropTarget: true, rest: at.bid }),
    });
    figures.push({ seat, ...at.figure });
    items.push({ id: `taken:${seat}`, kind: 'taken', ...at.pile, tricks: over ? 0 : past ? taken - (shown!.winner === seat ? 1 : 0) : taken, label: '' });
    labels.push(...table.words(k, seat, `${SEAT_SHAPES[v.seats.indexOf(seat) % SEAT_SHAPES.length]} ${name}`, score(v.scores[seat])));
    if (over || bid === null) return;
    // On track while the tricks taken are the bid: brass then, and grey once there are too many or the hand is over.
    const state = bidding || (taken < bid && !past) ? 'open' : taken === bid ? 'exact' : 'missed';
    const text = bidding ? String(bid) : `${taken}/${bid}`;
    items.push({ id: `said:${seat}`, kind: 'said', ...at.bid, state, label: `${name} ${said}${state === 'exact' && past ? ', exactly right' : ''}`, from: `seat:${seat}` });
    labels.push({ id: `said:${seat}`, x: at.bid.x + at.bid.w / 2, y: at.bid.y + at.bid.h / 2 - 1, text, size: narrow ? 15 : 26, within: { w: at.bid.w - 6, h: at.bid.h - 4 }, look: 'strong', colour: INK });
  });

  const turned = past?.turned ?? v.turned;
  if (!over) {
    // The pack lies under the card turned up, a little to one side.
    const t = table.turned;
    items.push({ id: 'stock', kind: 'kitty', x: t.x - t.w * 0.1, y: t.y + t.h * 0.04, w: t.w, h: t.h, count: v.stock ? 1 : 0, label: '' });
    items.push({ id: 'turned', piece: `card:${turned}`, from: 'stock', kind: 'card', ...t, card: turned, shade: false, won: false, label: `Trumps are ${SUIT_WORD[cardSuit(turned)]}: ${cardName(turned)} turned up` });
    labels.push({ id: 'trumps', x: t.x + t.w / 2, y: t.y - (narrow ? 9 : 14), text: 'Trumps', size: narrow ? 14 : 24, look: 'plain' });
  }

  if (over) {
    const ranked = [...v.seats].sort((a, b) => v.scores[b] - v.scores[a]);
    const rows = ranked.map((s) => ({ id: s, name: formatSeat(f, s), total: score(v.scores[s]), won: Boolean(f.outcome?.winners.includes(s)) }));
    const sheet = scoreSheet(table, rows, `Final scores: ${rows.map((r) => `${r.name} ${r.total}`).join(', ')}`);
    items.push(sheet.item);
    labels.push(...sheet.labels);
  } else if (bidding && f.seat !== null && v.bids[f.seat] === null) {
    // One tile for each number of tricks. They stay until you have bid, so you can think while the others do.
    const count = v.size + 1;
    const across = count <= 4 ? count : count <= 6 ? 3 : count <= 8 || narrow ? 4 : 6;
    const rows = Math.ceil(count / across);
    const [w, h, gap] = narrow ? (n > 4 ? [52, 56, 2] : [60, 60, 6]) : [across > 4 ? 94 : 100, 94, across > 4 ? 2 : 10];
    const y0 = centre.y - (rows * (h + gap) - gap) / 2 + (n > 4 ? 0 : 20);
    for (let b = 0; b < count; b++) {
      const row = Math.floor(b / across);
      const inRow = Math.min(across, count - row * across);
      const at = { x: centre.x + ((b % across) - (inRow - 1) / 2) * (w + gap) - w / 2, y: y0 + row * (h + gap), w, h };
      const move: Json = { kind: 'bid', tricks: b };
      const barred = b === v.barred;
      items.push({
        id: `bid:${b}`, kind: 'bid', ...at, barred, move, moveIndex: indexOf(f.legalMoves, move), selected: chosen?.kind === 'bid' && chosen.tricks === b, raise: 0,
        about: barred ? 'The dealer can’t make the bids add up to the tricks.' : `Take exactly ${b} to score ${10 + b}.`,
        draggable: mine, onto: [`seat:${around[0]}`], to: `seat:${around[0]}`, label: `Bid ${b}${barred ? ', not allowed' : ''}`, data: { bid: String(b) },
      });
      labels.push({ id: `bid:${b}`, x: at.x + w / 2, y: at.y + h / 2 - 1, text: String(b), size: narrow ? 26 : 40, within: { w: w - 8, h: h - 8 }, look: 'strong', colour: INK });
    }
  } else if (shown || v.phase === 'play') {
    items.push(...trickItems(f, table, around, shown ? shown.cards : v.trick, shown ? shown.winner : null));
  }

  const cards = past ? [] : v.hand;
  const lay = table.hand(cards.length);
  const playing = v.phase === 'play' && mine;
  if (playing) items.push({ id: 'table', kind: 'zone', unseen: true, ...table.cloth(lay, table.spots[0]), label: '', dropTarget: true });
  cards.forEach((c, i) => {
    const move: Json = { kind: 'play', card: c };
    const moveIndex = indexOf(f.legalMoves, move);
    const legal = moveIndex !== undefined;
    items.push({
      id: `hand:${c}`, piece: `card:${c}`, from: 'stock', kind: 'card', ...lay[i],
      // The cards you may play stand up from the rest.
      y: lay[i].y - (playing && legal ? 14 : 0),
      ...card, card: c, shade: playing && !legal, won: false, move, moveIndex,
      about: cardSuit(c) === v.trump ? 'A trump beats every card of another suit.' : 'The highest card of the suit led takes the trick, unless a trump is played.',
      draggable: playing, onto: ['table'], swing: true, selected: chosen?.kind === 'play' && chosen.card === c, raise: narrow ? 18 : 26,
      label: `${cardName(c)}${legal ? ', play' : ''}`, data: { card: c },
    });
  });

  const bids = v.seats.reduce((sum, s) => sum + (v.bids[s] ?? 0), 0);
  const handNo = past ? last!.handNo : v.handNo;
  return {
    width: table.width,
    height: table.height,
    status: status(f, v, past !== null),
    badge: `Hand ${handNo + 1}/${v.sizes.length}${over ? ' · Finished' : past ? '' : ` · ${SIGN[v.trump]} · Bids ${bids}/${v.size}`}`,
    confirmLabel: chosen?.kind === 'bid' ? `Bid ${chosen.tricks}` : chosen?.card ? `Play ${cardShort(chosen.card)}` : undefined,
    holding,
    items,
    labels,
    figures,
    places: shown || v.phase === 'play' ? table.spots : [],
    card: played,
    taken: shown?.winner ?? null,
    scored: past ? last!.points : null,
  };
}

/** The last trick in words, for screen readers. */
export function lastTrickWords(f: Frame): string | null {
  const v = f.view as unknown as View;
  const trick = v.lastTrick ?? ended(f)?.trick;
  return trick ? `Last trick: ${formatSeat(f, trick.winner)} won ${trick.cards.map((c) => cardShort(c.card)).join(' ')}` : null;
}
