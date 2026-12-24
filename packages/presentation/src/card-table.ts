// A card table for up to four, such as Hearts or Spades: where the players' hands, names, tricks and your own cards go, on a wide table and on
// a phone, how those pieces are painted, and the pause that lets everyone see a finished trick.
import type { Frame, SeatId, ToGame } from '@boardgamecommons/core';
import { useEffect, useRef, useState } from 'react';
import { sceneTouch, type TouchTable } from './hands/touch.ts';
import { handLayout, type Place } from './layout.ts';
import type { G, Paint, TableArt } from './paint.ts';
import { cardBack, cardFan, outline, playingCard, type Suit } from './pieces.ts';
import { HC_MARK, type FigureSpot, type Item, type Label, type Scene } from './scene.ts';
import { formatSeat } from './seat.ts';

const SIGN: Record<string, string> = { C: '♣', D: '♦', S: '♠', H: '♥' };
export const SUIT_WORD: Record<string, string> = { C: 'clubs', D: 'diamonds', S: 'spades', H: 'hearts' };
const RANK_WORD: Record<string, string> = { J: 'Jack', Q: 'Queen', K: 'King', A: 'Ace' };
const NUMBER = ['', '', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten'];

/** Words for a card such as `10H` or `QS`. */
export const cardSuit = (card: string): Suit => card.slice(-1) as Suit;
export const cardRank = (card: string): string => card.slice(0, -1);
/** `Q♠`, for a log or a small space. */
export const cardShort = (card: string): string => `${cardRank(card)}${SIGN[cardSuit(card)] ?? cardSuit(card)}`;
/** `Queen of spades`, which a screen reader says properly. */
export const cardName = (card: string): string => `${RANK_WORD[cardRank(card)] ?? NUMBER[Number(cardRank(card))] ?? cardRank(card)} of ${SUIT_WORD[cardSuit(card)] ?? cardSuit(card)}`;

/** The pieces every card table has. A game adds kinds of its own beside them. */
export type CardThing =
  /** A card face up. `shade` is a card you may not play now; `won` took the trick. */
  | (Item & { kind: 'card'; card: string; shade: boolean; won: boolean })
  /** A player: a fan of `cards` backs for the others, a name plate for you. */
  | (Item & { kind: 'seat'; cards: number; active: boolean; you: boolean })
  /** The tricks a player has taken this hand, face down. */
  | (Item & { kind: 'taken'; tricks: number })
  /** Where a dragged card may be let go: the cloth, or your hand for taking one back. */
  | (Item & { kind: 'zone' })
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
  /** Where each player's card lies in a trick, by `k`. Cards are put down by hand, so no two lie quite straight. */
  spots: Place[];
  /** `count` places in a row across the middle. */
  row(count: number): Place[];
  /** Your hand. */
  hand(count: number): Place[];
  /** Everything above your hand, for a card to be dropped on. `rest` is where it then lies. */
  cloth(hand: Place[], rest: Place): Pick<Item, 'x' | 'y' | 'w' | 'h' | 'rest'>;
}

export function cardTable(narrow: boolean): CardTable {
  const [width, height] = narrow ? [420, 690] : [1200, 700];
  const card = narrow ? { w: 80, h: 114 } : { w: 108, h: 154 };
  // The other players hold their cards along the top on a phone, and round the table on a wide screen.
  const fan = narrow ? { w: 128, h: 66 } : { w: 236, h: 104 };
  const plate = narrow ? { x: 135, y: 430, w: 150, h: 36 } : { x: 28, y: 580, w: 150, h: 88 };
  const boxes = [plate, ...(narrow ? [{ x: 8, y: 66 }, { x: 146, y: 46 }, { x: 284, y: 66 }] : [{ x: 52, y: 214 }, { x: 482, y: 34 }, { x: 912, y: 214 }]).map((at) => ({ ...at, ...fan }))];
  const heap = narrow ? { w: 24, h: 34 } : { w: 50, h: 71 };
  const centre = narrow ? { x: width / 2, y: 284 } : { x: width / 2, y: 305 };
  const reach = narrow ? { x: 100, y: 64 } : { x: 152, y: 86 };
  const seat = (k: number): CardSeat => {
    const box = boxes[k];
    if (k === 0)
      return {
        box,
        figure: narrow ? { x: 96, y: 470, size: 88 } : { x: 68, y: 572, size: 128 },
        words: { x: narrow ? width / 2 : box.x + box.w / 2, y: box.y + (narrow ? box.h / 2 : 30), align: 'middle' },
        pile: { ...(narrow ? { x: box.x + box.w + 12, y: box.y + 1 } : { x: box.x + 100, y: box.y - heap.h - 14 }), ...heap },
      };
    // The words of the player across sit beside the fan on a wide table, where there is room; everyone else's go under it.
    const beside = !narrow && k === 2;
    const words = beside ? { x: box.x + box.w + 22, y: box.y + 38, align: 'start' as const } : { x: box.x + box.w / 2, y: box.y + box.h + (narrow ? 12 : 22), align: 'middle' as const };
    return {
      box,
      // They stand in front of their fans.
      figure: { x: box.x + box.w / 2, y: box.y + box.h - (narrow ? 10 : 14), size: narrow ? 84 : 128 },
      words,
      pile: { ...(beside ? { x: words.x + 142, y: box.y + 14 } : { x: box.x + (narrow ? 6 : -14), y: box.y + box.h + (narrow ? 2 : 6) }), ...heap },
    };
  };
  const row = (count: number) => Array.from({ length: count }, (_, i) => ({ x: centre.x + (i - (count - 1) / 2) * (card.w + (narrow ? 14 : 26)) - card.w / 2, y: centre.y - card.h / 2, tilt: 0 }));
  return {
    narrow, width, height, card, centre, seat, row,
    words(k, id, name, points) {
      const { x, y, align } = seat(k).words;
      if (k === 0 && narrow) return [{ id: `name:${id}`, x, y, text: `${name}  ${points}`, size: 17, look: 'strong' }];
      return [
        { id: `name:${id}`, x, y, text: name, size: narrow ? 14 : 20, align, look: 'plain' },
        { id: `score:${id}`, x, y: y + (narrow ? 20 : 34), text: points, size: narrow ? 20 : 32, align, look: 'strong' },
      ];
    },
    spots: [
      { x: centre.x, y: centre.y + reach.y, tilt: -2 },
      { x: centre.x - reach.x, y: centre.y, tilt: 5 },
      { x: centre.x, y: centre.y - reach.y, tilt: 3 },
      { x: centre.x + reach.x, y: centre.y, tilt: -6 },
    ].map((s) => ({ x: s.x - card.w / 2, y: s.y - card.h / 2, tilt: s.tilt })),
    hand: (count) => handLayout(count, narrow ? { x: width / 2, bottom: height - 6, width: width - 6, card, perRow: 7, peek: 66, step: 56 } : { x: width / 2 + 74, bottom: height - 6, width: 900, card, step: 70, arc: 16, spread: 7 }),
    // Anywhere above your hand counts as the table, so a card needs only a short pull.
    cloth: (hand, rest) => ({ x: 0, y: 0, w: width, h: Math.min(...hand.map((l) => l.y), height - card.h) - card.h * 0.1, rest: { ...rest, ...card } }),
  };
}

/** A trick's cards where they lie. `winner` is set while a finished one is being shown: whoever took it then gathers it in. */
export function trickItems(f: Frame, table: CardTable, around: readonly SeatId[], cards: readonly { seat: SeatId; card: string }[], winner: SeatId | null): CardThing[] {
  return cards.map(({ seat, card }) => ({
    id: `trick:${seat}`,
    piece: `card:${card}`,
    from: `seat:${seat}`,
    to: winner === null ? undefined : `taken:${winner}`,
    kind: 'card',
    ...table.spots[around.indexOf(seat)],
    ...table.card,
    card,
    shade: false,
    won: seat === winner,
    label: `${formatSeat(f, seat)} played ${cardName(card)}${seat === winner ? ', won trick' : seat === cards[0].seat ? ', led' : ''}`,
  }));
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
    if (t.kind === 'card') {
      playingCard(g, t.w, t.h, { rank: cardRank(t.card), suit: cardSuit(t.card) }, p);
      const radius = t.w * 0.09;
      if (t.shade) {
        g.beginPath();
        g.roundRect(0, 0, t.w, t.h + 1.6, radius);
        g.fillStyle = p.contrast ? 'rgba(128, 128, 128, 0.55)' : 'rgba(8, 40, 30, 0.42)';
        g.fill();
      } else if (t.selected || t.won) outline(g, t.w, t.h, { radius, state: 'chosen' }, p);
      else if (t.moveIndex !== undefined && p.contrast) outline(g, t.w, t.h, { radius, state: 'legal' }, p);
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
    if (t.kind === 'card') return `card:${t.card}:${t.w}:${t.shade}:${Boolean(t.selected || t.won)}:${t.moveIndex !== undefined}`;
    if (t.kind === 'zone') return 'zone';
    if (t.kind === 'taken') return `taken:${t.w}:${t.tricks}`;
    return t.kind === 'seat' ? `seat:${t.w}:${t.cards}:${t.active}:${t.you}` : `sheet:${t.w}`;
  },

  height: (t: CardThing): number => (t.kind === 'card' ? 1 : t.kind === 'sheet' ? 2 : 0),
} satisfies Pick<TableArt<CardScene>, 'board' | 'look' | 'height'> & { piece: unknown };

/** For `useExtra`: true for a moment after a trick is finished, so that everyone sees it before it is gathered in. The view must say `handNo`,
 * `phase` ('play' while tricks are played), `tricksDone` and `lastTrick`. */
export function useTrickHold(msg: ToGame): boolean {
  const v = msg.frame.view as { handNo: number; phase: string; tricksDone: number; lastTrick: unknown };
  const [holding, setHolding] = useState(false);
  const prev = useRef<{ handNo: number; tricksDone: number } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const clear = () => {
      if (timer.current !== null) {
        clearTimeout(timer.current);
        timer.current = null;
      }
    };
    const p = prev.current;
    prev.current = { handNo: v.handNo, tricksDone: v.tricksDone };
    if (msg.pending !== null || v.phase !== 'play' || !v.lastTrick) {
      clear();
      setHolding(false);
      return;
    }
    if (p && p.handNo === v.handNo && v.tricksDone > p.tricksDone) {
      const motion = document.documentElement.dataset.motion;
      if (motion === 'off') {
        clear();
        setHolding(false);
        return;
      }
      clear();
      setHolding(true);
      timer.current = setTimeout(() => {
        timer.current = null;
        setHolding(false);
      }, motion === '2x' ? 600 : 1200);
    }
    return clear;
  }, [v.handNo, v.tricksDone, v.phase, v.lastTrick, msg.pending]);

  return holding;
}

/** What a player at a card table may be seen touching: whatever `name` names, and the cloth above the hand. Name only what everyone sees, so never
 * a card in the hand, or one laid out and not yet played. */
export function cardTouch<T extends Item>(scene: Scene<T>, f: Frame, name: (item: T) => string | undefined): TouchTable {
  const narrow = scene.width < scene.height;
  const at = (seat: SeatId) => {
    const i = scene.items.find((t) => t.id === `seat:${seat}`)!;
    return seat === (f.seat ?? f.seats[0]) ? { x: scene.width / 2, y: scene.height } : { x: i.x + i.w / 2, y: i.y + i.h / 2 };
  };
  return sceneTouch<T>(scene, {
    seats: Object.fromEntries(f.seats.map((s) => [s, at(s)])),
    top: narrow ? { x: 210, y: 284, rx: 205, ry: 205 } : { x: 600, y: 305, rx: 540, ry: 205 },
    name,
  });
}
