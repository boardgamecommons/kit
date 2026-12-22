// Suit Streak's semantic presentation model: the one place that decides what the table shows and where.
// Both renderers draw this Scene through art.ts, and the accessibility mirror reads it. Change the game here first.
//
// A card is one physical piece wherever it lies: `piece` names it, `from` says where it is dealt from and `to` where it goes. That is all the Kit
// needs to deal, play and stack it.
import { SEAT_SHAPES, type Frame, type ToGame } from '@boardgamecommons/core';
import { handLayout, indexOf, type Item, type Label, type Scene } from '@boardgamecommons/presentation';
import { CARDS } from '../src/cards.ts';

type View = { hand: string[]; handSizes: Record<string, number>; deckSize: number; last: string | null; scores: Record<string, number> };
export type CardData = { id: string; image: string; name: string; suit: string; value: string; text: string };

export type Thing =
  | (Item & { kind: 'card'; card: CardData })
  | (Item & { kind: 'seat'; cards: number; active: boolean })
  | (Item & { kind: 'you'; active: boolean })
  | (Item & { kind: 'deck'; count: number })
  | (Item & { kind: 'zone' });
export type TableScene = Scene<Thing> & {
  card: { w: number; h: number };
  /** Where played cards go. */
  pile: { x: number; y: number };
  mat: { x: number; y: number; w: number; h: number };
  /** The last play, for celebrating it. */
  play: { card: string; points: number; doubled: boolean } | null;
};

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
  const [W, H] = narrow ? [420, 690] : [1200, 700];
  const card = narrow ? { w: 116, h: 166 } : { w: 152, h: 218 };
  const items: Thing[] = [];
  const labels: Label[] = [];
  const say = (seat: string) => `${SEAT_SHAPES[f.seats.indexOf(seat) % SEAT_SHAPES.length]} ${seatName(f, seat)}`;

  // The other players, in rows across the top.
  const others = f.seats.filter((s) => s !== f.seat);
  const maxCols = narrow ? 3 : 4;
  const rows = Math.ceil(others.length / maxCols);
  const cols = rows ? Math.ceil(others.length / rows) : 0;
  const plate = narrow ? { w: 130, h: 60 } : { w: 262, h: 92 };
  for (let i = 0; i < others.length; i++) {
    const seat = others[i];
    const row = Math.floor(i / cols);
    const n = Math.min(cols, others.length - row * cols);
    const gap = narrow ? 8 : 24;
    const x = W / 2 + ((i % cols) - n / 2) * (plate.w + gap) + gap / 2;
    const y = (narrow ? 6 : 10) + row * (plate.h + 8);
    items.push({ id: `seat:${seat}`, kind: 'seat', x, y, ...plate, cards: v.handSizes[seat] ?? 0, active: f.activeSeats.includes(seat), label: `${seatName(f, seat)}: ${v.handSizes[seat]} cards, ${v.scores[seat]} points` });
    const tx = x + plate.w * (narrow ? 0.5 : 0.52);
    labels.push(
      { id: `name:${seat}`, x: tx, y: y + plate.h * 0.3, text: say(seat), size: narrow ? 13 : 19, align: 'start' },
      { id: `score:${seat}`, x: tx, y: y + plate.h * 0.68, text: String(v.scores[seat] ?? 0), size: narrow ? 22 : 34, align: 'start', look: 'strong' },
    );
  }

  // The mat in the middle: the deck, and the pile everyone plays to.
  const midY = Math.max(narrow ? 220 : 196, 26 + rows * (plate.h + 8));
  const gap = narrow ? 26 : 44;
  const deck = { x: W / 2 - card.w - gap / 2, y: midY };
  const pile = { x: W / 2 + gap / 2, y: midY };
  const mat = { x: deck.x - (narrow ? 20 : 34), y: midY - 14, w: card.w * 2 + gap + (narrow ? 40 : 68), h: card.h + 28 };
  const mine = f.seat !== null && f.activeSeats.includes(f.seat);
  if (mine) items.push({ id: 'zone', kind: 'zone', ...mat, label: 'Table', dropTarget: true });
  items.push({ id: 'deck', kind: 'deck', ...deck, ...card, label: `Deck, ${v.deckSize} cards`, count: v.deckSize });
  if (v.deckSize) labels.push({ id: 'deck', x: deck.x + card.w / 2, y: deck.y + card.h / 2, text: String(v.deckSize), size: narrow ? 20 : 26, look: 'badge' });

  const plays = f.log.flatMap((e) => e.events).filter((e) => e.type === 'play');
  const lastPlay = plays.at(-1);
  if (v.last)
    items.push({
      id: 'played',
      piece: `card:${v.last}`,
      from: lastPlay ? `seat:${lastPlay.seat}` : undefined,
      // The next card lands on this one, so it stays put while it goes.
      to: 'played',
      kind: 'card',
      ...pile,
      ...card,
      tilt: [-3, 2, 4, -1][plays.length % 4],
      card: data(v.last),
      label: `Last played: ${data(v.last).name}`,
    });

  // Your hand and your score.
  if (f.seat !== null) {
    const you = narrow ? { x: W / 2 - 75, y: H - card.h - 62, w: 150, h: 36 } : { x: 34, y: H - 116, w: 156, h: 90 };
    items.push({ id: `seat:${f.seat}`, kind: 'you', ...you, active: mine, label: `You: ${v.scores[f.seat]} points` });
    const score = String(v.scores[f.seat] ?? 0);
    if (narrow) labels.push({ id: 'you', x: W / 2, y: you.y + 18, text: `${say(f.seat)}  ${score}`, size: 17, look: 'strong' });
    else labels.push({ id: 'you', x: you.x + you.w / 2, y: you.y + 26, text: say(f.seat), size: 19 }, { id: 'yours', x: you.x + you.w / 2, y: you.y + 60, text: score, size: 34, look: 'strong' });
  }
  const hand = v.hand ?? [];
  const places = handLayout(hand.length, { x: W / 2, bottom: H - 6, width: narrow ? W - 12 : 780, card, step: card.w + (narrow ? 8 : 14), arc: narrow ? 0 : 8, spread: narrow ? 0 : 4 });
  const suit = v.last && data(v.last).suit;
  hand.forEach((id, i) => {
    const move = { kind: 'play', card: id };
    const c = data(id);
    const doubles = mine && suit === c.suit;
    items.push({
      id: `card:${id}`,
      from: 'deck',
      kind: 'card',
      ...places[i],
      ...card,
      label: `${c.name}, ${c.suit} ${c.value}${c.text ? `: ${c.text}` : ''}${doubles ? ', scores double' : ''}`,
      move,
      moveIndex: indexOf(f.legalMoves, move),
      selected: JSON.stringify(pending) === JSON.stringify(move),
      raise: 24,
      draggable: mine,
      preview: mine ? { value: `+${Number(c.value) * (doubles ? 2 : 1)}` } : undefined,
      card: c,
    });
  });
  return {
    width: W,
    height: H,
    status: status(f, v),
    confirmLabel: (pending as { card?: string } | null)?.card ? `Play ${data((pending as { card: string }).card).name}` : undefined,
    items,
    labels,
    card,
    pile,
    mat,
    play: lastPlay ? { card: String(lastPlay.card), points: Number(lastPlay.points), doubled: Number(lastPlay.points) > Number(data(String(lastPlay.card)).value) } : null,
  };
}

/** Each suit pairs a colour with a mark, so no suit depends on colour alone. */
export const SUITS: Record<string, { colour: string; mark: string }> = {
  Ember: { colour: '#a83a1f', mark: '▲' },
  Tide: { colour: '#17608f', mark: '●' },
  Gale: { colour: '#2f6b3a', mark: '◆' },
};
export const suitOf = (s: string) => SUITS[s] ?? { colour: '#5b3a8c', mark: '■' };
