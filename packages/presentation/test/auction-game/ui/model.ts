// The auction fixture's table, made only of the Kit's card table.
import { SEAT_SHAPES, type Json, type ToGame } from '@boardgamecommons/core';
import { bidBox, cardName, cardShort, cardTable, copies, formatSeat, indexOf, kittyItem, openHand, trickItems, wonBid, type Bid, type CardScene, type CardThing, type FigureSpot, type Label, type Suit } from '@boardgamecommons/presentation';
import { STRAINS } from '../src/bids.ts';
import type { View } from '../src/index.ts';

const SIGN: Record<string, string> = { C: '♣', D: '♦', H: '♥', S: '♠', N: 'NT' };
const WORD: Record<string, string> = { C: 'clubs', D: 'diamonds', H: 'hearts', S: 'spades', N: 'no trumps' };
const bid = (call: string): Bid => ({ call, text: call[0] + SIGN[call[2]], name: `${call[0]} ${WORD[call[2]]}`, suit: call[2] === 'N' ? undefined : (call[2] as Suit) });
const said = (call: string | undefined) => (!call ? '–' : { pass: 'Pass', double: '×2', redouble: '×4' }[call] ?? bid(call).text);

export type AuctionScene = CardScene & { holding: boolean };

export function model({ frame: f, pending }: ToGame, narrow: boolean, _local: string | null = null, extra?: unknown): AuctionScene {
  const v = f.view as unknown as View;
  const n = v.seats.length;
  const me = f.seat ? Math.max(0, v.seats.indexOf(f.seat)) : 0;
  const around = v.seats.map((_, k) => v.seats[(me + k) % n]);
  const holding = Boolean(extra) && v.lastTrick !== null && v.phase === 'play';
  const open = v.dummy ? around.indexOf(v.dummy) : 0;
  const auctioning = v.phase === 'auction';
  const table = cardTable(narrow, { players: n as 3 | 4, auction: auctioning, open });
  const mine = f.seat !== null && f.activeSeats.includes(f.seat);
  const chosen = pending as { kind?: string; card?: string; call?: string } | null;
  const items: CardThing[] = [];
  const labels: Label[] = [];
  const figures: FigureSpot[] = [];
  const top = v.calls.findLast((c) => STRAINS.includes(c.call.slice(-1)) && c.call.length === 3);
  const doubled = v.calls.slice(top ? v.calls.indexOf(top) : 0).findLast((c) => /double/.test(c.call))?.call;

  around.forEach((seat, k) => {
    const at = table.seat(k);
    const name = formatSeat(f, seat);
    items.push({ id: `seat:${seat}`, kind: 'seat', ...at.box, cards: k && k !== open ? v.handSizes[seat] : 0, you: k === 0, active: v.turn === seat, label: `${name}: ${v.handSizes[seat]} cards`, dropTarget: (auctioning && mine && k === 0) || undefined });
    figures.push({ seat, ...at.figure });
    items.push({ id: `taken:${seat}`, kind: 'taken', ...at.pile, tricks: v.taken[seat] - (holding && v.lastTrick!.winner === seat ? 1 : 0), label: v.taken[seat] ? `${name} took ${v.taken[seat]}` : '' });
    labels.push(...table.words(k, seat, `${SEAT_SHAPES[v.seats.indexOf(seat)]} ${name}`, auctioning ? said(v.calls.findLast((c) => c.seat === seat)?.call) : String(v.taken[seat])));
  });

  if (auctioning) {
    const level = (c: string) => Number(c[0]) * 5 + STRAINS.indexOf(c[2]);
    const rows = [...STRAINS].reverse().map((s) => [1, 2, 3, 4, 5, 6, 7].map((l) => ({ ...bid(`${l}-${s}`), gone: top && level(`${l}-${s}`) < level(top.call) })));
    const calls: Bid[] = [{ call: 'pass', text: 'Pass', name: 'Pass' }, ...(n === 4 ? [doubled === 'double' ? { call: 'redouble', text: '×4', name: 'Redouble' } : { call: 'double', text: '×2', name: 'Double' }] : [])];
    const box = bidBox(f, table, { rows, calls, made: v.calls, stands: top?.call ?? null, move: (call) => ({ kind: 'call', call }), pending });
    items.push(...box.items);
    labels.push(...box.labels);
  } else if (v.declarer && top) {
    const won = wonBid(f, table, around.indexOf(v.declarer), v.declarer, bid(top.call));
    items.push(won.item);
    labels.push(won.label);
  }
  if (auctioning) items.push(kittyItem(table, v.kittySize));

  const held = (seat: string) => (seat === f.seat ? v.hand : seat === v.dummy ? (v.shown ?? []) : []);
  if (v.phase === 'play') items.push(...trickItems(f, table, around, holding ? v.lastTrick!.cards : v.trick, holding ? v.lastTrick!.winner : null, held));

  const lay = table.hand(v.hand.length);
  const handing = mine && !holding && (v.phase === 'play' || v.phase === 'discard');
  const fromDummy = handing && v.phase === 'play' && v.dummy !== null && v.seats[(v.seats.indexOf(v.leader) + v.trick.length) % n] === v.dummy;
  if (handing) items.push({ id: 'table', kind: 'zone', unseen: true, ...table.cloth(lay, v.phase === 'discard' ? table.row(v.size)[v.kittySize] : table.spots[fromDummy ? open : 0]), label: '', dropTarget: true });
  const act = (card: string, last: boolean, live: boolean): Partial<CardThing> & { shade: boolean } => {
    const move: Json = { kind: v.phase === 'discard' ? 'discard' : 'play', card };
    const moveIndex = live ? indexOf(f.legalMoves, move) : undefined;
    return { move: live ? move : undefined, moveIndex, shade: live && moveIndex === undefined, draggable: live, onto: ['table'], swing: true, selected: live && last && chosen?.card === card };
  };
  if (v.dummy && open) for (const i of openHand(f, table, v.dummy, v.shown!)) items.push({ ...i, ...(fromDummy && act(i.card, copies(v.shown!, v.dummy).find((c) => c.piece === i.piece)!.last, true)) } as CardThing);
  copies(v.hand, f.seat ?? '').forEach(({ card, copy, piece, last }, i) =>
    items.push({ id: `hand:${card}${copy}`, piece, from: `seat:${f.seat}`, kind: 'card', ...lay[i], ...table.card, card, won: false, label: cardName(card), data: { card }, raise: narrow ? 18 : 26, ...act(card, last, handing && !fromDummy) } as CardThing));
  if (v.phase === 'discard')
    copies(v.kitty, 'kitty').forEach(({ card, copy, piece }, i) => items.push({ id: `laid:${card}${copy}`, piece, kind: 'card', from: `seat:${f.seat}`, to: `seat:${v.declarer}`, ...table.row(v.size)[i], ...table.card, card, shade: false, won: false, label: `Laid away: ${cardName(card)}` }));

  const turn = mine ? { auction: 'Your turn: bid, double or pass.', discard: 'Your turn: lay a card away.', play: fromDummy ? 'Your turn: play a card from the open hand.' : 'Your turn: play a card.', over: '' }[v.phase] : `Waiting for ${formatSeat(f, v.turn ?? v.seats[0])}…`;
  return {
    width: table.width, height: table.height, status: f.outcome ? 'Game over.' : turn, items, labels, figures, holding,
    confirmLabel: chosen?.call ? (chosen.call.length === 3 ? `Bid ${said(chosen.call)}` : { pass: 'Pass', double: 'Double', redouble: 'Redouble' }[chosen.call]) : chosen?.card ? `Play ${cardShort(chosen.card)}` : undefined,
    places: v.phase === 'play' ? table.spots : v.phase === 'discard' ? table.row(v.size) : [], card: table.card,
  };
}
