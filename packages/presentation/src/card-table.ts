// A card table for three to seven, such as Hearts, Spades or Oh Hell: where the players' hands, names, tricks and your own cards go, on a wide table and on
// a phone, with an auction's bids and a hand laid face up; how those pieces are painted, and the pause that lets everyone see a finished trick.
import { canonicalJson, SEAT_SHAPES, type Frame, type Json, type SeatId, type ToGame } from '@boardgamecommons/core';
import { useEffect, useState } from 'react';
import { sceneTouch, type TouchTable } from './hands/touch.ts';
import { handLayout, type Place } from './layout.ts';
import { instant, motionSpeed, onSkip } from './motion-setting.ts';
import type { G, Paint, TableArt } from './paint.ts';
import { cardBack, cardFan, outline, playingCard, SUIT_INK, tile, type Suit } from './pieces.ts';
import { HC_MARK, indexOf, type FigureSpot, type Item, type Label, type Scene } from './scene.ts';
import { formatSeat } from './seat.ts';

const SIGN: Record<string, string> = { C: '♣', D: '♦', S: '♠', H: '♥' };
export const SUIT_WORD: Record<string, string> = { C: 'clubs', D: 'diamonds', S: 'spades', H: 'hearts' };
const RANK_WORD: Record<string, string> = { J: 'Jack', Q: 'Queen', K: 'King', A: 'Ace' };
const NUMBER = ['', '', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten'];

/** Words for a card such as `10H` or `QS`, or for the joker, `X`. */
export const cardSuit = (card: string): Suit => card.slice(-1) as Suit;
export const cardRank = (card: string): string => card.slice(0, -1);
/** `Q♠`, for a log or a small space. */
export const cardShort = (card: string): string => card === 'X' ? 'Joker' : `${cardRank(card)}${SIGN[cardSuit(card)] ?? cardSuit(card)}`;
/** `Queen of spades`, which a screen reader says properly. */
export const cardName = (card: string): string => card === 'X' ? 'Joker' : `${RANK_WORD[cardRank(card)] ?? NUMBER[Number(cardRank(card))] ?? cardRank(card)} of ${SUIT_WORD[cardSuit(card)] ?? cardSuit(card)}`;

/** The pieces every card table has. A game adds kinds of its own beside them. */
export type CardThing =
  /** A card face up. `shade` is a card you may not play now; `won` took the trick. */
  | (Item & { kind: 'card'; card: string; shade: boolean; won: boolean })
  /** A player: a fan of `cards` backs for the others, a name plate for you. */
  | (Item & { kind: 'seat'; cards: number; active: boolean; you: boolean })
  /** The tricks a player has taken this hand, face down. */
  | (Item & { kind: 'taken'; tricks: number })
  /** Cards set aside in the deal, face down. */
  | (Item & { kind: 'kitty'; count: number })
  /** Something to say in an auction, or the bid that was won, lying by its bidder. `state` says a bid is too low now, or is the one to beat. */
  | (Item & { kind: 'call'; state: 'open' | 'gone' | 'stands' })
  /** Where a dragged card may be let go: the cloth, or your hand for taking one back. */
  | (Item & { kind: 'zone' })
  /** The score plate of a pair, with `of` studs, `lit` of them filled. */
  | (Item & { kind: 'pair'; ink: string; lit: number; of: number })
  | (Item & { kind: 'sheet' });

export interface CardScene<T extends Item = CardThing> extends Scene<T> {
  /** Places printed on the cloth for cards. */
  places: Place[];
  card: { w: number; h: number };
}

/** Where one player's things go. `k` counts clockwise from you: you, then left, across and right. */
export interface CardSeat {
  /** The fan of cards, or your plate. */
  box: { x: number; y: number; w: number; h: number };
  figure: Pick<FigureSpot, 'x' | 'y' | 'size'>;
  /** The name, with the score under it. */
  words: { x: number; y: number; align: 'start' | 'middle' };
  /** The tricks taken, clear of a score as wide as "102 +26". */
  pile: { x: number; y: number; w: number; h: number };
  /** Where the bid this player won lies while the hand is played. */
  bid: { x: number; y: number; w: number; h: number };
}

export interface CardTableOptions {
  /** How many sit here. Default 4. */
  players?: 3 | 4 | 5 | 6 | 7;
  /** `auction` and `open` are for three or four.
   * Set it during an auction: a wide table then clears its middle for the bids. */
  auction?: boolean;
  /** Whose hand lies face up, clockwise from you: 2 is your partner's. It takes the top of the table, and the others make room. */
  open?: number;
}

export interface CardTable {
  narrow: boolean;
  width: number;
  height: number;
  card: { w: number; h: number };
  centre: { x: number; y: number };
  seat(k: number): CardSeat;
  /** The name and the points of a player, as labels. */
  words(k: number, seat: SeatId, name: string, points: string): Label[];
  /** How big a card lies in a trick: as big as yours at a table of three or four, and smaller where more sit down. A Scene's `card`. */
  played: { w: number; h: number };
  /** Where a card turned up for trumps lies all through the hand. */
  turned: { x: number; y: number; w: number; h: number };
  /** Where each player's card lies in a trick, by `k`. Cards are put down by hand, so no two lie quite straight. */
  spots: Place[];
  /** `count` places in a row across the middle. */
  row(count: number): Place[];
  /** Your hand. */
  hand(count: number): Place[];
  /** The hand laid face up, in cards of its own size. `openHand` makes its items. */
  open(count: number): Place[];
  openCard: { w: number; h: number };
  kitty: { x: number; y: number; w: number; h: number };
  /** Where the bids go, and the calls that are not bids. */
  bids: { x: number; y: number; w: number; h: number; most: { w: number; h: number } };
  calls: { x: number; y: number; w: number; h: number };
  /** Everything above your hand, for a card to be dropped on. `rest` is where it then lies. */
  cloth(hand: Place[], rest: Place): Pick<Item, 'x' | 'y' | 'w' | 'h' | 'rest'>;
}

/** Where the fans of the other four, five or six go. */
function round(narrow: boolean, players: number): { x: number; y: number }[] {
  const [l, r] = narrow ? [4, 324] : [28, 1002];
  const [upper, lower] = narrow ? [72, 206] : [62, 262];
  if (players === 5) return [{ x: l, y: narrow ? 150 : 170 }, ...(narrow ? [{ x: 112, y: 26 }, { x: 216, y: 26 }] : [{ x: 240, y: 56 }, { x: 616, y: 56 }]), { x: r, y: narrow ? 150 : 170 }];
  const top = players === 6 ? (narrow ? [{ x: 164, y: 26 }] : [{ x: 423, y: 56 }]) : narrow ? [{ x: 112, y: 26 }, { x: 216, y: 26 }] : [{ x: 240, y: 56 }, { x: 616, y: 56 }];
  return [{ x: l, y: lower }, { x: l, y: upper }, ...top, { x: r, y: upper }, { x: r, y: lower }];
}

/** Where the cards of a bigger trick lie about the middle, on a phone and on a wide table. Each is near its player and none covers another. */
const RING: Record<number, [phone: [number, number][], wide: [number, number][]]> = {
  5: [[[0, 54], [-76, 6], [-38, -94], [38, -94], [76, 6]], [[0, 76], [-116, 76], [-58, -72], [58, -72], [116, 76]]],
  6: [[[0, 54], [-76, 54], [-76, -44], [0, -96], [76, -44], [76, 54]], [[0, 76], [-116, 76], [-116, -72], [0, -72], [116, -72], [116, 76]]],
  7: [[[0, 64], [-76, 82], [-76, -10], [-35, -100], [35, -100], [76, -10], [76, 82]], [[0, 76], [-116, 76], [-168, -72], [-56, -72], [56, -72], [168, -72], [116, 76]]],
};

export function cardTable(narrow: boolean, { players = 4, auction = false, open = 0 }: CardTableOptions = {}): CardTable {
  const [width, height] = narrow ? [420, 690] : [1200, 700];
  const card = narrow ? { w: 80, h: 114 } : { w: 108, h: 154 };
  // The other players hold their cards along the top on a phone, and round the table on a wide screen.
  const fan = narrow ? { w: 128, h: 66 } : { w: 236, h: 104 };
  const plate = narrow ? { x: 135, y: auction ? 438 : 430, w: 150, h: 36 } : { x: 28, y: 580, w: 150, h: 88 };
  const [left, across, right] = (narrow ? [{ x: 8, y: 66 }, { x: 146, y: 46 }, { x: 284, y: 66 }] : [{ x: 52, y: 214 }, { x: 482, y: 34 }, { x: 912, y: 214 }]).map((at) => ({ ...at, ...fan }));
  // An auction on a wide table needs the whole middle, so the player across keeps only a small fan along the edge.
  const strip = auction && !narrow;
  if (strip) [left.x, right.x] = [28, 936], Object.assign(across, { x: 500, y: 4, w: 64, h: 32 });
  // Five or more sit close round the table, each with a smaller fan: up the left side, along the top and down the right.
  const many = players > 4;
  const near = narrow ? { w: 92, h: 48 } : { w: 170, h: 76 };
  const boxes = [plate, ...(many ? round(narrow, players).map((at) => ({ ...at, ...near })) : players === 3 ? [left, right] : [left, across, right])];
  // A hand laid face up takes the top. Whoever is left goes to the sides, in the order they sit.
  if (open) {
    const small = narrow ? { y: 146, w: 92, h: 48 } : { y: 224, ...fan };
    const sides = [{ ...left, ...small, x: narrow ? 6 : 28 }, { ...right, ...small, x: narrow ? 322 : 936 }];
    const others = boxes.map((_, k) => k).filter((k) => k && k !== open);
    others.forEach((k, i) => (boxes[k] = sides[others.length > 1 ? i : k === 1 ? 0 : 1]));
    boxes[open] = narrow ? { x: 7, y: 2, w: 406, h: 130 } : { x: 282, y: 4, w: 636, h: 202 };
  }
  const heap = narrow ? { w: 24, h: 34 } : { w: 50, h: 71 };
  const centre = { x: width / 2, y: many ? (narrow ? 277 : 330) : open ? (narrow ? 308 : 364) : narrow ? 284 : 305 };
  const played = many ? (narrow ? { w: 60, h: 86 } : { w: 92, h: 131 }) : card;
  const reach = narrow ? { x: 100, y: open ? 52 : 64 } : { x: 152, y: open ? 68 : 86 };
  const token = narrow ? { w: 40, h: 28 } : { w: 64, h: 44 };
  const seat = (k: number): CardSeat => {
    const box = boxes[k];
    if (k === 0)
      return {
        box,
        figure: narrow ? (auction ? { x: 108, y: 477, size: 42 } : { x: 96, y: 470, size: 88 }) : { x: 68, y: 572, size: 128 },
        words: { x: narrow ? width / 2 : box.x + box.w / 2, y: box.y + (narrow ? box.h / 2 : 30), align: 'middle' },
        pile: { ...(narrow ? { x: box.x + box.w + 12, y: box.y + 1 } : { x: box.x + 100, y: box.y - heap.h - 14 }), ...heap },
        bid: { ...(narrow ? { x: box.x + box.w + 48, y: box.y + 4 } : { x: box.x + 93, y: box.y - heap.h - 26 - token.h }), ...token },
      };
    if (k === open || (strip && players === 4 && k === 2)) {
      // One line of words: under an open hand, or beside the small fan.
      const [x, y] = k !== open ? [box.x + box.w + 12, box.y + box.h / 2] : narrow ? [box.x + 146, 148] : [box.x + 82, 230];
      return {
        box,
        figure: k !== open ? { x: box.x - 26, y: 35, size: 32 } : narrow ? { x: box.x + 122, y: 168, size: 40 } : { x: box.x + 40, y: 268, size: 64 },
        words: { x, y, align: 'start' },
        pile: { ...(narrow ? { x: 288, y: 140 } : { x: 792, y: 214 }), ...heap },
        bid: { ...(narrow ? { x: 262, y: 172 } : { x: 854, y: 222 }), ...token },
      };
    }
    if (many) {
      // The name, and under it one row: the tricks taken, the bid and the score. On a wide table they stand beside the fans along the top.
      const beside = !narrow && box.y < 60 && box.x > 28 && box.x < 1000;
      const [x, y] = beside ? [box.x + box.w + 14, box.y + 20] : [box.x, box.y + box.h + (narrow ? 12 : 20)];
      const line = y + (narrow ? 24 : 38);
      return {
        box,
        figure: { x: box.x + box.w / 2, y: box.y + box.h - (narrow ? 8 : 12), size: narrow ? 56 : 104 },
        words: { x: x + box.w / 2, y, align: 'middle' },
        pile: narrow ? { x: x + 1, y: line - 14, w: 20, h: 28 } : { x, y: line - 23, w: 34, h: 48 },
        bid: narrow ? { x: x + 25, y: line - 13, w: 36, h: 26 } : { x: x + 44, y: line - 22, ...token },
      };
    }
    // The words of the player across sit beside the fan on a wide table, where there is room; everyone else's go under it.
    const beside = !narrow && !open && players === 4 && k === 2;
    const words = beside ? { x: box.x + box.w + 22, y: box.y + 38, align: 'start' as const } : { x: box.x + box.w / 2, y: box.y + box.h + (narrow ? 12 : 22), align: 'middle' as const };
    return {
      box,
      // They stand in front of their fans.
      figure: { x: box.x + box.w / 2, y: box.y + box.h - (narrow ? 10 : 14), size: narrow ? (open ? 48 : 84) : 128 },
      words,
      pile: { ...(beside ? { x: words.x + 142, y: box.y + 14 } : { x: box.x + (narrow ? 6 : -14), y: box.y + box.h + (narrow ? 2 : 6) }), ...heap },
      bid: { ...(beside ? { x: box.x - token.w - 12, y: box.y + 30 } : { x: box.x + box.w - token.w + (narrow ? 0 : 14), y: box.y + box.h + (narrow ? 20 : 12) }), ...token },
    };
  };
  const row = (count: number) => Array.from({ length: count }, (_, i) => ({ x: centre.x + (i - (count - 1) / 2) * (card.w + (narrow ? 14 : 26)) - card.w / 2, y: centre.y - card.h / 2, tilt: 0 }));
  const openCard = narrow ? { w: 56, h: 80 } : { w: 78, h: 108 };
  return {
    narrow, width, height, card, centre, seat, row, openCard, played,
    turned: narrow ? { x: 352, y: 342, w: 60, h: 86 } : { x: 1076, y: 512, w: 100, h: 142 },
    // Two rows, each card clear enough of the next to be tapped with a finger, on a phone held sideways too.
    open: (count) => handLayout(count, narrow ? { x: width / 2, bottom: 130, width: 406, card: openCard, perRow: 7, peek: 48, step: 58 } : { x: width / 2, bottom: 204, width: 640, card: openCard, perRow: 7, peek: 92, step: 92 }),
    kitty: many ? (narrow ? { x: 324, y: 392, ...heap } : { x: 1016, y: 440, ...heap }) : narrow ? { x: 198, y: 4, ...heap } : { x: 842, y: 4, w: 26, h: 36 },
    bids: many ? (narrow ? { x: 101, y: 132, w: 218, h: 280, most: { w: 84, h: 62 } } : { x: 230, y: 160, w: 740, h: 340, most: { w: 126, h: 91 } }) : narrow ? { x: 2, y: 178, w: 416, h: 250, most: { w: 84, h: 48 } } : { x: 276, y: 42, w: 648, h: 463, most: { w: 126, h: 91 } },
    calls: narrow ? { x: 292, y: 432, w: 126, h: 48 } : { x: 936, y: 398, w: 236, h: 91 },
    words(k, id, name, points) {
      const { x, y, align } = seat(k).words;
      if (align === 'start' && (k === open || strip)) return [{ id: `name:${id}`, x, y, text: `${name}  ${points}`, size: narrow ? 16 : 22, align, look: 'strong' }];
      if (k && many) {
        const room = near.w;
        return [
          { id: `name:${id}`, x, y, text: name, size: narrow ? 14 : 20, align, fit: room, look: 'plain' },
          { id: `score:${id}`, x: x + room / 2, y: seat(k).bid.y + seat(k).bid.h / 2, text: points, size: narrow ? 17 : 28, align: 'end', look: 'strong' },
        ];
      }
      if (k === 0 && narrow) return [{ id: `name:${id}`, x, y, text: `${name}  ${points}`, size: 17, look: 'strong' }];
      return [
        { id: `name:${id}`, x, y, text: name, size: narrow ? 14 : 20, align, look: 'plain' },
        { id: `score:${id}`, x, y: y + (narrow ? 20 : 34), text: points, size: narrow ? 20 : 32, align, look: 'strong' },
      ];
    },
    spots: many ? RING[players][narrow ? 0 : 1].map(([x, y], k) => ({ x: centre.x + x - played.w / 2, y: centre.y + y - played.h / 2, tilt: [-2, 4, -3, 2, -4, 3, -5][k] })) : [
      { x: centre.x, y: centre.y + reach.y, tilt: -2 },
      { x: centre.x - reach.x, y: centre.y, tilt: 5 },
      { x: centre.x, y: centre.y - reach.y, tilt: 3 },
      { x: centre.x + reach.x, y: centre.y, tilt: -6 },
    ].filter((_, k) => players === 4 || k !== 2).map((s) => ({ x: s.x - card.w / 2, y: s.y - card.h / 2, tilt: s.tilt })),
    hand: (count) => handLayout(count, narrow ? { x: width / 2, bottom: height - 6, width: width - 6, card, perRow: 7, peek: 66, step: 56 } : { x: width / 2 + 74, bottom: height - 6, width: 944, card, step: 74, arc: 18, spread: 6 }),
    // Anywhere above your hand counts as the table, so a card needs only a short pull.
    cloth: (hand, rest) => ({ x: 0, y: 0, w: width, h: Math.min(...hand.map((l) => l.y), height - card.h) - card.h * 0.1, rest: { ...rest, ...played } }),
  };
}

/** Names for the cards of one hand, in order, where the pack may hold two of a card: add `copy` to an item's id. `piece` is for `Item.piece` in such a
 * pack, so that the card played is the one that travels. Neither says which of the two it is. */
export function copies(cards: readonly string[], owner: SeatId): { card: string; copy: string; piece: string; last: boolean }[] {
  return cards.map((card, i) => {
    const n = cards.slice(0, i + 1).filter((c) => c === card).length;
    const copy = n > 1 ? `:${n}` : '';
    return { card, copy, piece: `card:${card}:${owner}${copy}`, last: !cards.includes(card, i + 1) };
  });
}

/** A trick's cards where they lie. `winner` is set while a finished one is being shown: whoever took it then gathers it in. In a pack with two of
 * some cards, `left` gives the cards a seat still holds, where you can see them, or an empty list: see `copies`. */
export function trickItems(f: Frame, table: CardTable, around: readonly SeatId[], cards: readonly { seat: SeatId; card: string }[], winner: SeatId | null, left?: (seat: SeatId) => readonly string[]): CardThing[] {
  return cards.map(({ seat, card }) => ({
    id: `trick:${seat}`,
    piece: left ? copies([...left(seat), card], seat).at(-1)!.piece : `card:${card}`,
    from: `seat:${seat}`,
    to: winner === null ? undefined : `taken:${winner}`,
    kind: 'card',
    ...table.spots[around.indexOf(seat)],
    ...table.played,
    card,
    shade: false,
    won: seat === winner,
    label: `${formatSeat(f, seat)} played ${cardName(card)}${seat === winner ? ', won trick' : seat === cards[0].seat ? ', led' : ''}`,
  }));
}

/** A hand laid face up for everyone, such as dummy's, at the top of a table made with `open`. Give it cards everyone may see and nothing else.
 * To let a player play from it, add the move to its items. */
export function openHand(f: Frame, table: CardTable, seat: SeatId, cards: readonly string[]): (CardThing & { kind: 'card' })[] {
  const lay = table.open(cards.length);
  return copies(cards, seat).map(({ card, copy, piece }, i) => ({
    id: `open:${card}${copy}`, piece, from: `seat:${seat}`, kind: 'card', ...lay[i], ...table.openCard, card, shade: false, won: false, label: `${formatSeat(f, seat)} shows ${cardName(card)}`,
  }));
}

/** A kitty lying face down. It is the same for everyone, so it never says what it holds. */
export const kittyItem = (table: CardTable, count: number): CardThing => ({ id: 'kitty', kind: 'kitty', ...table.kitty, count, label: count ? `Kitty, ${count} card${count === 1 ? '' : 's'}` : '' });

/** One tile of a bid box. */
export interface Bid {
  /** What the auction calls it, such as `4H` or `pass`. */
  call: string;
  /** Printed on the tile: `4♥`. */
  text: string;
  /** Said aloud: `4 hearts`. */
  name: string;
  /** The suit it is printed in the colour of. */
  suit?: Suit;
  /** A few characters under it, such as what the bid is worth: `200`. The bidder's shape takes their place once it is made. */
  note?: string;
  /** True once a higher bid stands. */
  gone?: boolean;
  about?: string;
}

const INK = '#1f2430';
const sizeOf = (text: string, w: number, h: number) => Math.min(h * 0.46, (w - 10) / (text.length * 0.68));

/** A box of bids to take one from: a tile for each, in rows, with pass and double beside your hand. Every tile stays in its place all through the
 * auction. A bid that has been made carries its bidder's shape, and the one that stands is brass. On a phone seven to a row and five rows fit, each
 * large enough for a finger. Lay the table out with `auction` for it. */
export function bidBox(f: Frame, table: CardTable, o: {
  rows: readonly (readonly Bid[])[];
  /** Those that are not bids: pass, and double or redouble. */
  calls: readonly Bid[];
  /** Everything said so far, in order. */
  made: readonly { seat: SeatId; call: string }[];
  /** The bid that stands. */
  stands: string | null;
  move(call: string): Json;
  pending: Json | null;
}): { items: CardThing[]; labels: Label[] } {
  const items: CardThing[] = [];
  const labels: Label[] = [];
  const { narrow, bids, calls } = table;
  const mine = f.seat !== null && f.activeSeats.includes(f.seat);
  const chosen = o.pending === null ? null : canonicalJson(o.pending);
  const put = (b: Bid, x: number, y: number, w: number, h: number, by?: SeatId) => {
    const move = o.move(b.call);
    const state = b.call === o.stands ? 'stands' : b.gone ? 'gone' : 'open';
    items.push({
      id: `call:${b.call}`, kind: 'call', x, y, w, h, state, about: b.about, raise: 0,
      // Someone who only watches has nothing to say here.
      ...(f.seat !== null && { move, moveIndex: indexOf(f.legalMoves, move), selected: chosen === canonicalJson(move), draggable: mine, onto: [`seat:${f.seat}`], to: `seat:${f.seat}` }),
      label: `${b.name}${by === undefined ? '' : `, bid by ${formatSeat(f, by)}`}${state === 'stands' ? ', stands' : ''}`,
      data: { call: b.call },
    });
    const alone = by === undefined && !b.note;
    // A bid nobody can make any more is dimmed, so its ink stays dark enough to read.
    const colour = state === 'gone' || !b.suit ? INK : SUIT_INK[b.suit];
    labels.push({ id: `call:${b.call}`, x: x + w / 2, y: y + h * (alone ? 0.5 : b.note ? 0.37 : 0.4), text: b.text, size: sizeOf(b.text, w, h), within: { w: w - 6, h: h * (alone ? 0.8 : 0.56) }, look: 'strong', colour });
    if (by !== undefined) labels.push({ id: `by:${b.call}`, x: x + w / 2, y: y + h * 0.79, text: SEAT_SHAPES[f.seats.indexOf(by) % SEAT_SHAPES.length], size: h * 0.28, within: { w, h: h * 0.28 }, colour: INK });
    else if (b.note) labels.push({ id: `note:${b.call}`, x: x + w / 2, y: y + h * 0.73, text: b.note, size: h * 0.25, within: { w: w - 6, h: h * 0.3 }, colour: INK });
  };
  const gap = 2;
  const across = Math.max(...o.rows.map((r) => r.length));
  const w = Math.min(bids.most.w, (bids.w - gap * (across - 1)) / across);
  const h = Math.min(bids.most.h, (bids.h - gap * (o.rows.length - 1)) / o.rows.length);
  const [x0, y0] = [bids.x + (bids.w - across * (w + gap) + gap) / 2, bids.y + (bids.h - o.rows.length * (h + gap) + gap) / 2];
  o.rows.forEach((row, r) => row.forEach((b, c) => put(b, x0 + c * (w + gap), y0 + r * (h + gap), w, h, o.made.find((m) => m.call === b.call)?.seat)));
  const each = (calls.w - (o.calls.length - 1) * (narrow ? 4 : 8)) / o.calls.length;
  o.calls.forEach((b, i) => put(b, calls.x + i * (each + (narrow ? 4 : 8)), calls.y, each, calls.h));
  return { items, labels };
}

/** The bid that was won, lying by the player who won it for as long as the hand lasts. */
export function wonBid(f: Frame, table: CardTable, k: number, seat: SeatId, b: Bid): { item: CardThing; label: Label } {
  const spot = table.seat(k).bid;
  // `8NT` and `Open` need a wider piece than `7♥`. It grows to the left, where there is always room.
  const more = Math.min(2, Math.max(0, b.text.length - 2)) * spot.w * 0.2;
  const at = { ...spot, x: spot.x - more, w: spot.w + more };
  return {
    item: { id: 'bid', kind: 'call', piece: `call:${b.call}`, from: `seat:${seat}`, ...at, state: 'stands', label: `${formatSeat(f, seat)} plays ${b.name}` },
    label: { id: 'bid', x: at.x + at.w / 2, y: at.y + at.h / 2, text: b.text, size: sizeOf(b.text, at.w, at.h * 1.3), within: { w: at.w - 6, h: at.h * 0.86 }, look: 'strong', colour: b.suit ? SUIT_INK[b.suit] : INK },
  };
}

/** The final scores on a sheet in the middle of the table, best first. `label` is the whole of it in words. */
export function scoreSheet(table: CardTable, rows: { id: string; name: string; total: string; won: boolean }[], label: string): { item: CardThing; labels: Label[] } {
  const { narrow, centre } = table;
  const sheet = narrow ? { w: 300, h: 250 } : { w: 420, h: 320 };
  const [x, y] = [centre.x - sheet.w / 2, centre.y - sheet.h / 2 + (narrow ? 0 : 40)];
  return {
    item: { id: 'over', kind: 'sheet', x, y, ...sheet, label },
    labels: rows.flatMap((r, i) => {
      const row = { y: y + (sheet.h / (rows.length + 1)) * (i + 1), size: r.won ? (narrow ? 26 : 36) : narrow ? 19 : 25, look: r.won ? ('strong' as const) : ('plain' as const), colour: '#2a1c10' };
      return [{ id: `rank:${r.id}`, x: x + 34, text: `${r.won ? '★ ' : ''}${r.name}`, align: 'start' as const, ...row }, { id: `total:${r.id}`, x: x + sheet.w - 34, text: r.total, align: 'end' as const, ...row }];
    }),
  };
}

/** The two pairs' scores on plates at the top corners, yours first. `team` is the pair's number, the same on every player's screen, so that a finger
 * on a plate can be shown to the others. Studs count something small towards a mark: bags, or points to win. */
export function pairPlates(table: CardTable, pairs: { team: number; name: string; ink: string; total: string; lit?: number; of?: number; label: string }[]): { items: (CardThing & { kind: 'pair' })[]; labels: Label[] } {
  const { narrow, width } = table;
  const plate = narrow ? { w: 150, h: 42, y: 2 } : { w: 236, h: 84, y: 28 };
  const edge = narrow ? 4 : 28;
  const at = pairs.map((p, i) => ({ ...p, x: i ? width - plate.w - edge : edge, y: plate.y + plate.h * (p.of ? 0.37 : 0.52) }));
  return {
    items: at.map(({ team, x, ink, lit = 0, of = 0, label }) => ({ id: `pair:${team}`, kind: 'pair', ...plate, x, ink, lit, of, label })),
    labels: at.flatMap(({ name, x, y, ink, total }): Label[] => [
      { id: `plate:${name}`, x: x + (narrow ? 18 : 26), y, text: name, size: narrow ? 15 : 22, within: { w: plate.w * 0.36, h: plate.h * 0.8 }, align: 'start', tone: ink },
      { id: `points:${name}`, x: x + plate.w - (narrow ? 10 : 18), y, text: total, size: narrow ? 20 : 34, within: { w: plate.w * 0.4, h: plate.h * 0.8 }, align: 'end', look: 'strong' },
    ]),
  };
}

function paintPlate(g: G, t: CardThing & { kind: 'pair' }, p: Paint): void {
  const ink = p.contrast ? (p.dark ? '#ffffff' : '#000000') : t.ink;
  g.beginPath();
  g.roundRect(0, 0, t.w, t.h, 10);
  g.fillStyle = p.contrast ? (p.dark ? '#000000' : '#ffffff') : 'rgba(0, 0, 0, 0.34)';
  g.fill();
  [g.lineWidth, g.strokeStyle] = [p.contrast ? 2 : 1.25, ink];
  g.stroke();
  g.beginPath();
  g.roundRect(6, 7, 4, t.h - 14, 2);
  g.fillStyle = ink;
  g.fill();
  // Ten studs fill the plate, and fewer keep the same spacing.
  const [from, step, r] = [t.w > 200 ? 32 : 24, (t.w - (t.w > 200 ? 56 : 40)) / 9, t.w > 200 ? 4.5 : 3];
  for (let i = 0; i < t.of; i++) {
    g.beginPath();
    g.arc(from + i * step, t.h * 0.8, r, 0, Math.PI * 2);
    g.fillStyle = ink;
    if (i < t.lit) g.fill();
    g.globalAlpha = i < t.lit || p.contrast ? 1 : 0.55;
    g.lineWidth = 1.25;
    g.stroke();
    g.globalAlpha = 1;
  }
}

const GOLD = '#d9b56a';

/** How those pieces are painted: ivory cards, engraved backs, gold thread sewn into the cloth. A game with kinds of its own paints them first and
 * leaves the rest to this. */
export const cardArt = {
  board(g: G, s: CardScene<Item>, p: Paint): void {
    const ink = p.contrast ? (p.dark ? '#ffffff' : '#000000') : GOLD;
    // The other players' hands touch the cloth, until the match is over and they hold none.
    if (!p.contrast && s.places.length)
      for (const t of s.items as CardThing[]) {
        if (t.kind !== 'seat' || t.you) continue;
        const [cx, cy] = [t.x + t.w / 2, t.y + t.h * 0.86];
        const pool = g.createRadialGradient(0, 0, 0, 0, 0, t.w * 0.46);
        pool.addColorStop(0, 'rgba(0, 0, 0, 0.5)');
        pool.addColorStop(1, 'rgba(0, 0, 0, 0)');
        g.save();
        g.translate(cx, cy);
        g.scale(1, 0.34);
        g.fillStyle = pool;
        g.fillRect(-t.w, -t.w, t.w * 2, t.w * 2);
        g.restore();
      }
    const { w, h } = s.card;
    // A place for each card, stitched in gold.
    for (const at of s.places) {
      g.save();
      g.translate(at.x + w / 2, at.y + h / 2);
      g.rotate((at.tilt * Math.PI) / 180);
      g.beginPath();
      g.roundRect(-w / 2 - 5, -h / 2 - 5, w + 10, h + 10, w * 0.12);
      if (!p.contrast) {
        g.fillStyle = 'rgba(0, 0, 0, 0.13)';
        g.fill();
      }
      [g.lineWidth, g.strokeStyle, g.globalAlpha] = [1.75, ink, p.contrast ? 1 : 0.6];
      g.setLineDash([7, 4]);
      g.stroke();
      g.restore();
    }
  },

  /** `back` paints a card's back. Default: the Kit's burgundy one. */
  piece(g: G, t: CardThing, p: Paint, back: (g: G, w: number, h: number, p: Paint) => void = (g, w, h, p) => cardBack(g, w, h, {}, p)): void {
    if (t.kind === 'zone') return;
    if (t.kind === 'pair') return paintPlate(g, t, p);
    if (t.kind === 'card') {
      if (t.side === 'back') return back(g, t.w, t.h, p);
      playingCard(g, t.w, t.h, { rank: cardRank(t.card), suit: cardSuit(t.card) }, p);
      const radius = t.w * 0.09;
      if (t.shade) {
        g.beginPath();
        g.roundRect(0, 0, t.w, t.h + 1.6, radius);
        g.fillStyle = p.contrast ? 'rgba(128, 128, 128, 0.55)' : 'rgba(8, 40, 30, 0.42)';
        g.fill();
      } else if (t.selected || t.won) outline(g, t.w, t.h, { radius, state: 'chosen' }, p);
      else if (t.moveIndex !== undefined) {
        if (p.contrast) outline(g, t.w, t.h, { radius, state: 'legal' }, p);
        else {
          g.beginPath();
          g.roundRect(1, 1, t.w - 2, t.h - 2, Math.max(0, radius - 1));
          [g.lineWidth, g.strokeStyle] = [1.7, '#daaa50'];
          g.stroke();
        }
      }
    } else if (t.kind === 'call') {
      const radius = Math.min(10, t.h * 0.18);
      g.save();
      // Drawn just inside its target, so tiles that touch still look apart.
      g.translate(1.5, 1.5);
      const [w, h] = [t.w - 3, t.h - 6];
      tile(g, w, h, { colour: p.contrast ? (t.state === 'gone' ? '#b4b4b4' : '#ffffff') : t.state === 'stands' ? '#d9b56a' : t.state === 'gone' ? '#9a9c8b' : '#efe3c6', radius, side: 3 }, p);
      if (!p.contrast && t.state !== 'gone' && Math.min(w, h) > 12) {
        // The recessed line catches light along its lower lip.
        for (const [offset, ink] of [[1, '#fff9de'], [0, '#98723e']] as const) {
          g.beginPath();
          g.roundRect(3, 2 + offset, w - 6, h - 6, radius * 0.7);
          [g.lineWidth, g.strokeStyle, g.globalAlpha] = [1, ink, 0.6];
          g.stroke();
        }
        g.globalAlpha = 1;
      }
      if (p.contrast) {
        // Every tile has an edge, and the bid that stands among the others a second one inside it.
        [g.lineWidth, g.strokeStyle] = [2, '#000000'];
        for (const m of t.state === 'stands' && t.id !== 'bid' ? [0, 5] : [0]) {
          g.beginPath();
          g.roundRect(m, m, w - m * 2, h - m * 2, radius);
          g.stroke();
        }
      }
      if (t.selected || t.moveIndex !== undefined) outline(g, w, h, { radius, state: t.selected ? 'chosen' : 'legal' }, p);
      g.restore();
    } else if (t.kind === 'kitty') {
      for (let i = 0; i < Math.min(t.count, 8); i++) {
        g.save();
        g.translate(i * t.w * 0.05, -i * t.h * 0.045);
        back(g, t.w, t.h, p);
        g.restore();
      }
    } else if (t.kind === 'taken') {
      // Each trick lies across the one before, so they can be counted.
      for (let i = 0; i < Math.min(t.tricks, 13); i++) {
        g.save();
        g.translate(t.w / 2, t.h / 2 - i * t.h * 0.035);
        if (i % 2) g.rotate(-0.24);
        g.translate(-t.w / 2, -t.h / 2);
        back(g, t.w, t.h, p);
        g.restore();
      }
    } else if (t.kind === 'seat') {
      const edge = p.contrast ? (t.active ? HC_MARK.chosen : p.dark ? '#ffffff' : '#000000') : t.active ? '#ffcf5c' : null;
      if (t.you) {
        g.beginPath();
        g.roundRect(0, 0, t.w, t.h, 12);
        g.fillStyle = p.contrast ? (p.dark ? '#000000' : '#ffffff') : 'rgba(0, 0, 0, 0.26)';
        g.fill();
        if (edge) outline(g, t.w, t.h, { radius: 12, state: t.active ? 'chosen' : 'legal' }, p);
      } else {
        if (t.cards) cardFan(g, t.w, t.h, t.cards, p, back);
        // Whose turn it is: a bar of light at the foot of the fan.
        if (t.active) {
          g.beginPath();
          g.roundRect(t.w * 0.2, t.h - 3, t.w * 0.6, 6, 3);
          g.fillStyle = edge ?? '#ffcf5c';
          if (p.contrast) [g.lineWidth, g.strokeStyle] = [4, HC_MARK.halo], g.stroke();
          else [g.shadowColor, g.shadowBlur] = ['#ffcf5c', 16 * p.scale];
          g.fill();
        }
      }
    } else {
      g.beginPath();
      g.roundRect(0, 0, t.w, t.h, 6);
      g.fillStyle = p.material('paper', '#f6ecd4');
      g.fill();
      [g.lineWidth, g.strokeStyle] = [1.5, p.contrast ? '#000000' : '#b99a5c'];
      for (const m of p.contrast ? [0] : [9, 13]) {
        g.beginPath();
        g.roundRect(m, m, t.w - m * 2, t.h - m * 2, 3);
        g.stroke();
      }
    }
  },

  look(t: CardThing): string {
    if (t.kind === 'card') return t.side === 'back' ? `back:${t.w}` : `card:${t.card}:${t.w}:${t.shade}:${Boolean(t.selected || t.won)}:${t.moveIndex !== undefined}`;
    if (t.kind === 'zone') return 'zone';
    if (t.kind === 'pair') return `pair:${t.ink}:${t.w}:${t.lit}:${t.of}`;
    if (t.kind === 'call') return `call:${t.w}:${t.h}:${t.state}:${Boolean(t.selected)}:${t.moveIndex !== undefined}`;
    if (t.kind === 'kitty') return `kitty:${t.w}:${t.count}`;
    if (t.kind === 'taken') return `taken:${t.w}:${t.tricks}`;
    return t.kind === 'seat' ? `seat:${t.w}:${t.cards}:${t.active}:${t.you}` : `sheet:${t.w}`;
  },

  height: (t: CardThing): number => (t.kind === 'card' ? 1 : t.kind === 'sheet' || (t.kind === 'call' && t.move !== undefined) ? 2 : 0),
} satisfies Pick<TableArt<CardScene>, 'board' | 'look' | 'height'> & { piece: unknown };

/** Spread into a game's art beside `cardArt`, this makes its cards handle like cards: see `TableArt.card`. Those in your hand and in one laid open are
 * two fans, and a card somebody plays comes face down from their hand and turns over in the air. */
export const cardFeel = {
  card: (t: Item): string | null => (t.kind !== 'card' ? null : (/^(hand|open):/.exec(t.id)?.[1] ?? '')),
  reverse: <T extends Item>(t: T): T => ({ ...t, side: 'back' }),
};

/** For `useExtra`: true for a moment after a trick is finished, so that everyone sees it before it is gathered in. The view must say `handNo`,
 * `phase` ('play' while tricks are played), `tricksDone` and `lastTrick`. */
export function useTrickHold(msg: ToGame): boolean {
  const v = msg.frame.view as { handNo: number; phase: string; tricksDone: number; lastTrick: unknown };
  const count = v.handNo * 100 + v.tricksDone;
  /** The tricks that need no showing any more. */
  const [shown, setShown] = useState(count);
  // Worked out while drawing, so the table never flashes past the trick first.
  const holding = count > shown && v.phase === 'play' && Boolean(v.lastTrick) && msg.pending === null && !instant();
  useEffect(() => {
    if (!holding) return setShown(count);
    const done = () => setShown(count);
    const timer = setTimeout(done, 1200 / motionSpeed());
    const off = onSkip(done);
    return () => (clearTimeout(timer), off());
  }, [holding, count]);
  return holding;
}

/** What a player at a card table may be seen touching: whatever `name` names, and the cloth above the hand. Name only what everyone sees, so never
 * a card in the hand, or one laid out and not yet played. A tile never has a name here, and the cloth is closed while the bid box is out. A tile only one player
 * has, such as a suit for their joker, must not close it: the others could tell who has it. */
export function cardTouch<T extends Item>(scene: Scene<T>, f: Frame, name: (item: T) => string | undefined): TouchTable {
  const narrow = scene.width < scene.height;
  const open = scene.items.some((t) => t.id.startsWith('open:'));
  const calls = scene.items.some((t) => t.id.startsWith('call:'));
  const at = (seat: SeatId) => {
    const i = scene.items.find((t) => t.id === `seat:${seat}`)!;
    return seat === (f.seat ?? f.seats[0]) ? { x: scene.width / 2, y: scene.height } : { x: i.x + i.w / 2, y: i.y + i.h / 2 };
  };
  return sceneTouch<T>(scene, {
    seats: Object.fromEntries(f.seats.map((s) => [s, at(s)])),
    top: calls ? { x: 0, y: 0, rx: 1, ry: 1 } : f.seats.length > 4 ? (narrow ? { x: 210, y: 277, rx: 106, ry: 136 } : { x: 600, y: 330, rx: 370, ry: 155 }) : open ? (narrow ? { x: 210, y: 308, rx: 205, ry: 172 } : { x: 600, y: 364, rx: 540, ry: 146 }) : narrow ? { x: 210, y: 284, rx: 205, ry: 205 } : { x: 600, y: 305, rx: 540, ry: 205 },
    // Its owner holds the cards of an open hand as their own, so on every screen a finger on one is a finger on that player.
    name: (t) => (t.kind === 'call' && t.id !== 'bid' ? undefined : t.id.startsWith('open:') ? t.from : name(t)),
  });
}
