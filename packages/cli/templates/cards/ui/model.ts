// Suit Streak's semantic presentation model: the one place that decides what the table shows and where.
// The PixiJS stage (draw.ts), the Compatibility renderer (compat.tsx) and the mirror all read this Scene.
// Change the game here first; the renderers only draw what the model says.
import type { Frame, ToGame } from '@boardgamecommons/core';
import { CARDS } from '../src/cards.ts';
import { indexOf, type Item, type Scene } from '@boardgamecommons/presentation';

type View = { hand: string[]; handSizes: Record<string, number>; deckSize: number; last: string | null; scores: Record<string, number> };
export type CardData = { id: string; image: string; name: string; suit: string; value: string; text: string };

export type Thing =
  | (Item & { kind: 'card'; card: CardData; legal: boolean })
  | (Item & { kind: 'played'; card: CardData | null })
  | (Item & { kind: 'seat'; seat: string; index: number; name: string; cards: number; score: number; active: boolean })
  | (Item & { kind: 'deck'; count: number })
  | (Item & { kind: 'zone' });
export type TableScene = Scene<Thing>;

const byId = new Map(CARDS.map((c) => [c.id, { id: c.id, image: `../${c.image}`, name: c.fields.name ?? c.id, suit: c.fields.suit ?? '', value: c.fields.value ?? '', text: c.fields.text ?? '' }]));
const data = (id: string): CardData => byId.get(id) ?? { id, image: '', name: id, suit: '', value: '', text: '' };

export const seatName = (f: Frame, seat: string) => (seat === f.seat ? 'You' : f.bots.includes(seat) ? `Bot ${f.seats.indexOf(seat) + 1}` : `Player ${f.seats.indexOf(seat) + 1}`);

function status(f: Frame, v: View): string {
  if (f.outcome) {
    const w = f.outcome.winners.map((s) => seatName(f, s));
    return `Game over: ${w.join(' and ')} ${w.length > 1 || w[0] === 'You' ? 'win' : 'wins'} with ${v.scores[f.outcome.winners[0]]} points.`;
  }
  if (f.seat !== null && f.activeSeats.includes(f.seat)) return v.last ? `Your turn: a ${data(v.last).suit} card scores double.` : 'Your turn: play a card.';
  return f.activeSeats.length ? `Waiting for ${seatName(f, f.activeSeats[0])}…` : 'Watching.';
}

export function model({ frame: f, pending }: ToGame, narrow: boolean): TableScene {
  const v = f.view as unknown as View;
  const W = narrow ? 420 : 960;
  const items: Thing[] = [];
  const others = f.seats.filter((s) => s !== f.seat);
  const maxCols = narrow ? 2 : 4;
  const rows = others.length ? Math.ceil(others.length / maxCols) : 0;
  const cols = rows ? Math.ceil(others.length / rows) : 0;
  const plate = narrow ? { w: 170, h: rows > 1 ? 84 : 88 } : { w: 220, h: rows > 1 ? 88 : 104 };
  const topY = rows > 1 ? 16 : 24;
  const rowGap = 8;
  for (let r = 0; r < rows; r++) {
    const rowSeats = others.slice(r * cols, (r + 1) * cols);
    const gap = (W - rowSeats.length * plate.w) / (rowSeats.length + 1);
    const y = topY + r * (plate.h + rowGap);
    rowSeats.forEach((seat, c) =>
      items.push({
        id: `seat:${seat}`,
        kind: 'seat',
        x: gap + c * (plate.w + gap),
        y,
        ...plate,
        label: `${seatName(f, seat)}: ${v.handSizes[seat]} cards, ${v.scores[seat]} points`,
        seat,
        index: f.seats.indexOf(seat),
        name: seatName(f, seat),
        cards: v.handSizes[seat] ?? 0,
        score: v.scores[seat] ?? 0,
        active: f.activeSeats.includes(seat),
      }),
    );
  }

  const card = narrow ? { w: 126, h: 180 } : { w: 150, h: 210 };
  const platesBottom = rows ? topY + rows * plate.h + (rows - 1) * rowGap : 0;
  const midY = Math.max(136, platesBottom + 24);
  const H = Math.max(narrow ? 620 : 600, midY + card.h + 24 + card.h + 24);
  items.push({ id: 'deck', kind: 'deck', x: W / 2 - card.w - 20, y: midY, ...card, label: `Deck, ${v.deckSize} cards`, count: v.deckSize });
  items.push({ id: 'played', kind: 'played', x: W / 2 + 20, y: midY, ...card, label: v.last ? `Last played: ${data(v.last).name}` : 'No card played yet', card: v.last ? data(v.last) : null });

  const mine = f.seat !== null && f.activeSeats.includes(f.seat);
  if (mine) items.push({ id: 'zone', kind: 'zone', x: W / 2 - card.w - 30, y: midY - 20, w: 2 * card.w + 60, h: card.h + 40, label: 'Table', dropTarget: true });

  const hand = v.hand ?? [];
  const spread = Math.min(card.w + 24, (W - 24 - card.w) / Math.max(1, hand.length - 1));
  const left = (W - (card.w + spread * (hand.length - 1))) / 2;
  const handY = H - card.h - 24;
  hand.forEach((id, i) => {
    const move = { kind: 'play', card: id };
    const c = data(id);
    const moveIndex = indexOf(f.legalMoves, move);
    items.push({
      id: `card:${id}`,
      kind: 'card',
      x: left + i * spread,
      y: handY,
      ...card,
      label: `${c.name}, ${c.suit} ${c.value}${c.text ? `: ${c.text}` : ''}`,
      move,
      moveIndex,
      legal: moveIndex !== undefined,
      selected: JSON.stringify(pending) === JSON.stringify(move),
      draggable: mine,
      card: c,
    });
  });
  return { width: W, height: H, status: status(f, v), items };
}

/** Each suit pairs a colour with a mark. Shared by both renderers, so it lives here, not in draw.ts. */
export const SUITS: Record<string, { colour: string; mark: string }> = {
  Ember: { colour: '#c2462b', mark: '▲' },
  Tide: { colour: '#1f6fa8', mark: '●' },
  Gale: { colour: '#3f7d32', mark: '◆' },
};
export const suitOf = (s: string) => SUITS[s] ?? { colour: '#6b3fa0', mark: '■' };
