// Hearts' semantic presentation model: three opponents holding fans of cards, the trick or the pass in the middle, and your
// hand. Both renderers (through art.ts) and the mirror read it. A card is one piece wherever it lies, so it travels.
import { SEAT_SHAPES, type Frame, type Json, type ToGame } from '@boardgamecommons/core';
import { formatSeat, handLayout, indexOf, type FigureSpot, type Item, type Label, type Scene, type Suit } from '@boardgamecommons/presentation';

export interface LastTrick {
  cards: { seat: string; card: string }[];
  winner: string;
  points: number;
}

interface View {
  seats: string[];
  phase: 'pass' | 'play' | 'over';
  handNo: number;
  passDir: 'left' | 'right' | 'across' | 'hold';
  hand: string[];
  picked: Record<string, number>;
  myPicks: string[];
  handSizes: Record<string, number>;
  trick: { seat: string; card: string }[];
  lastTrick: LastTrick | null;
  turn: string | null;
  leader: string;
  broken: boolean;
  tricksDone: number;
  scores: Record<string, number>;
  handPoints: Record<string, number>;
}

const SUIT_SYM: Record<string, string> = { C: '♣', D: '♦', S: '♠', H: '♥' };
const SUIT_WORD: Record<string, string> = { C: 'clubs', D: 'diamonds', S: 'spades', H: 'hearts' };
const RANK_WORD: Record<string, string> = { J: 'Jack', Q: 'Queen', K: 'King', A: 'Ace' };
const NUMBER = ['', '', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten'];
const DIR: Record<string, string> = { left: 'Pass 3 cards left', right: 'Pass 3 cards right', across: 'Pass 3 cards across', hold: 'Keep your hand: no pass' };
const ARROW: Record<string, string> = { left: '← Pass left', right: 'Pass right →', across: '↑ Pass across' };

export const suit = (c: string) => c.slice(-1) as Suit;
export const rank = (c: string) => c.slice(0, -1);
const cardShort = (c: string) => `${rank(c)}${SUIT_SYM[suit(c)]}`;
const cardName = (c: string) => `${RANK_WORD[rank(c)] ?? NUMBER[Number(rank(c))] ?? rank(c)} of ${SUIT_WORD[suit(c)]}`;
const cardPoints = (c: string) => (c === 'QS' ? 13 : suit(c) === 'H' ? 1 : 0);
const pts = (n: number) => `${n} point${n === 1 ? '' : 's'}`;

export type Thing =
  /** A card face up. `shade` is a card you may not play now; `won` took the trick. */
  | (Item & { kind: 'card'; card: string; shade: boolean; won: boolean })
  /** A player: a fan of `cards` backs for the others, a name plate for you. */
  | (Item & { kind: 'seat'; cards: number; active: boolean; you: boolean })
  /** The tricks a player has taken this hand, face down. */
  | (Item & { kind: 'taken'; tricks: number })
  /** Where a dragged card may be let go: the cloth, or your hand for taking one back. */
  | (Item & { kind: 'zone' })
  | (Item & { kind: 'sheet' });
export interface HeartsScene extends Scene<Thing> {
  holding: boolean;
  /** Places printed on the cloth for cards. */
  places: { x: number; y: number; tilt: number }[];
  card: { w: number; h: number };
  /** Who took the last trick, for celebrating it. */
  taken: { by: string; points: number; queen: boolean } | null;
}

function parseStaged(local: string | null, v: View, pending: ToGame['pending']): string[] {
  const p = pending as { kind?: string; cards?: unknown } | null;
  if (p?.kind === 'pass' && Array.isArray(p.cards)) {
    return p.cards.filter((c): c is string => typeof c === 'string' && v.hand.includes(c)).slice(0, 3);
  }
  const prefix = `${v.handNo}:`;
  if (!local?.startsWith(prefix)) return [];
  return local.slice(prefix.length).split(',').filter((c, i, a) => v.hand.includes(c) && a.indexOf(c) === i).slice(0, 3);
}

function status(f: Frame, v: View, stagedCount: number): string {
  if (f.outcome) return `Game over: ${f.outcome.winners.map((w) => formatSeat(f, w)).join(' and ')} won.`;
  const mine = f.seat !== null && f.activeSeats.includes(f.seat);
  if (v.phase === 'pass') {
    if (!mine) return f.seat ? 'Waiting for the others to choose their pass…' : 'Watching the pass.';
    const chosen = v.myPicks.length || stagedCount;
    if (chosen === 3) return `Your turn: 3 cards ready to pass ${v.passDir}.`;
    const left = 3 - chosen;
    return `Your turn: choose ${left}${chosen > 0 ? ' more' : ''} card${left === 1 ? '' : 's'} to pass ${v.passDir}.`;
  }
  if (mine) {
    if (!v.trick.length) return v.tricksDone === 0 ? 'Your turn: lead the Two of clubs.' : 'Your turn: lead a card.';
    return `Your turn: follow ${SUIT_WORD[suit(v.trick[0].card)]} if you can.`;
  }
  return v.turn ? `Waiting for ${formatSeat(f, v.turn)}…` : 'Watching.';
}

function badge(v: View): string {
  if (v.phase === 'pass') return `Hand ${v.handNo + 1} · Passing`;
  if (v.phase === 'over') return `Hand ${v.handNo + 1} · Finished`;
  return `Hand ${v.handNo + 1} · Trick ${Math.min(v.tricksDone + 1, 13)}/13${v.broken ? ' · ♥' : ''}`;
}

function confirmLabel(v: View, pending: ToGame['pending']): string | undefined {
  const p = pending as { kind?: string; card?: string } | null;
  if (p?.kind === 'pass') return DIR[v.passDir];
  return p?.kind === 'play' && p.card ? `Play ${cardShort(p.card)}` : undefined;
}

/** Who passed you which cards this hand, from the log, so they arrive from that player. */
function received(f: Frame, seats: string[]): Map<string, string> {
  const from = new Map<string, string>();
  for (const e of f.log)
    for (const ev of e.events) {
      if (ev.type === 'hearts.deal') from.clear();
      if (ev.type === 'hearts.pass-received' && ev.seat === f.seat && Array.isArray(ev.cards) && typeof ev.from === 'string' && seats.includes(ev.from))
        for (const c of ev.cards) from.set(String(c), `seat:${ev.from}`);
    }
  return from;
}

/** Tricks taken this hand, from the log. The one still being shown is not on its pile yet. */
function tricks(f: Frame, holding: boolean): Record<string, number> {
  const won: Record<string, number> = {};
  let last = '';
  for (const e of f.log)
    for (const ev of e.events) {
      if (ev.type === 'hearts.deal') for (const s of Object.keys(won)) won[s] = 0;
      if (ev.type === 'hearts.trick-won') (last = String(ev.seat)), (won[last] = (won[last] ?? 0) + 1);
    }
  if (holding && won[last]) won[last]--;
  return won;
}

export function model({ frame: f, pending }: ToGame, narrow: boolean, local: string | null = null, extra?: unknown): HeartsScene {
  const v = f.view as unknown as View;
  const holding = Boolean(extra) && v.phase === 'play' && v.lastTrick !== null;
  const [W, H] = narrow ? [420, 690] : [1200, 700];
  const card = narrow ? { w: 80, h: 114 } : { w: 108, h: 154 };
  const items: Thing[] = [];
  const labels: Label[] = [];
  const me = f.seat ? Math.max(0, v.seats.indexOf(f.seat)) : 0;
  // Clockwise from you: you, then west, north, east.
  const around = [0, 1, 2, 3].map((k) => v.seats[(me + k) % 4]);
  const mine = f.seat !== null && f.activeSeats.includes(f.seat);

  const batchPass = v.phase === 'pass' && v.myPicks.length === 0 && mine;
  const staged = batchPass ? parseStaged(local, v, pending) : [];
  const byHandOrder = (a: string, b: string) => v.hand.indexOf(a) - v.hand.indexOf(b);

  // The other players hold their cards along the top on a phone, and round the table on a wide screen.
  const fan = narrow ? { w: 128, h: 66 } : { w: 236, h: 104 };
  const fans = narrow ? [null, { x: 8, y: 66 }, { x: 146, y: 46 }, { x: 284, y: 66 }] : [null, { x: 52, y: 214 }, { x: 482, y: 34 }, { x: 912, y: 214 }];
  const plate = narrow ? { x: 135, y: 430, w: 150, h: 36 } : { x: 28, y: 580, w: 150, h: 88 };
  const won = tricks(f, holding);
  const heap = narrow ? { w: 24, h: 34 } : { w: 50, h: 71 };
  const figures: FigureSpot[] = [];
  around.forEach((seat, k) => {
    const name = formatSeat(f, seat);
    const score = v.scores[seat] ?? 0;
    // Once the match is over, the last hand is already in the score.
    const taken = v.phase === 'over' ? 0 : (v.handPoints[seat] ?? 0);
    const cards = v.handSizes[seat] ?? 0;
    const active = !f.outcome && f.activeSeats.includes(seat);
    const at = fans[k] ? { ...fans[k], ...fan } : plate;
    const chosen = k === 0 && batchPass ? staged.length : (v.picked[seat] ?? 0);
    items.push({ id: `seat:${seat}`, kind: 'seat', ...at, cards: k === 0 ? 0 : cards, you: k === 0, active, label: `${name}: ${score} points${v.phase === 'over' ? '' : v.phase === 'pass' ? `, ${chosen}/3 chosen` : `, ${cards} cards, +${taken} this hand`}` });
    // The others stand in front of their fans, and you beside your plate.
    figures.push(k === 0 ? (narrow ? { seat, x: 96, y: 470, size: 88 } : { seat, x: 68, y: 572, size: 128 }) : { seat, x: at.x + at.w / 2, y: at.y + at.h - (narrow ? 10 : 14), size: narrow ? 84 : 128 });
    // North's words sit beside the fan on a wide table, where there is room; everyone else's go under it.
    const beside = !narrow && k === 2;
    const [x, y] = k === 0 ? (narrow ? [W / 2, plate.y + plate.h / 2] : [plate.x + plate.w / 2, plate.y + 30]) : beside ? [at.x + at.w + 22, at.y + 38] : [at.x + at.w / 2, at.y + at.h + (narrow ? 12 : 22)];
    // Beside the name, clear of the hand and of a score as wide as "102 +26".
    const pile = k === 0 ? (narrow ? { x: plate.x + plate.w + 12, y: plate.y + 1 } : { x: plate.x + 100, y: plate.y - heap.h - 14 }) : beside ? { x: x + 142, y: at.y + 14 } : { x: at.x + (narrow ? 6 : -14), y: at.y + at.h + (narrow ? 2 : 6) };
    items.push({ id: `taken:${seat}`, kind: 'taken', ...pile, ...heap, tricks: won[seat] ?? 0, label: won[seat] ? `${name} took ${won[seat]} trick${won[seat] === 1 ? '' : 's'}` : '' });
    const shape = SEAT_SHAPES[v.seats.indexOf(seat) % SEAT_SHAPES.length];
    const points = `${score}${taken ? `\u2002+${taken}` : ''}`;
    const align = beside ? ('start' as const) : ('middle' as const);
    if (k === 0 && narrow) labels.push({ id: `name:${seat}`, x, y, text: `${shape} ${name}  ${points}`, size: 17, look: 'strong' });
    else
      labels.push(
        { id: `name:${seat}`, x, y, text: `${shape} ${name}`, size: narrow ? 14 : 20, align, look: 'plain' },
        { id: `score:${seat}`, x, y: y + (narrow ? 20 : 34), text: points, size: narrow ? 20 : 32, align, look: 'strong' },
      );
  });

  const centre = narrow ? { x: W / 2, y: 284 } : { x: W / 2, y: 305 };
  const reach = narrow ? { x: 100, y: 64 } : { x: 152, y: 86 };
  // Cards are put down by hand, so no two lie quite straight.
  const spots = [
    { x: centre.x, y: centre.y + reach.y, tilt: -2 },
    { x: centre.x - reach.x, y: centre.y, tilt: 5 },
    { x: centre.x, y: centre.y - reach.y, tilt: 3 },
    { x: centre.x + reach.x, y: centre.y, tilt: -6 },
  ].map((s) => ({ x: s.x - card.w / 2, y: s.y - card.h / 2, tilt: s.tilt }));
  const slots = [-1, 0, 1].map((i) => ({ x: centre.x + i * (card.w + (narrow ? 14 : 26)) - card.w / 2, y: centre.y - card.h / 2, tilt: 0 }));

  if (v.phase === 'over') {
    const ranked = [...v.seats].sort((a, b) => (v.scores[a] ?? 0) - (v.scores[b] ?? 0));
    const sheet = narrow ? { w: 300, h: 250 } : { w: 420, h: 320 };
    const [x, y] = [centre.x - sheet.w / 2, centre.y - sheet.h / 2 + (narrow ? 0 : 40)];
    items.push({ id: 'over', kind: 'sheet', x, y, ...sheet, label: `Final scores: ${ranked.map((s) => `${formatSeat(f, s)} ${v.scores[s] ?? 0}`).join(', ')}` });
    ranked.forEach((s, i) => {
      const won = f.outcome?.winners.includes(s);
      const row = { y: y + (sheet.h / 5) * (i + 1), size: won ? (narrow ? 26 : 36) : narrow ? 19 : 25, look: won ? ('strong' as const) : ('plain' as const), colour: '#2a1c10' };
      labels.push({ id: `rank:${s}`, x: x + 34, text: `${won ? '★ ' : ''}${formatSeat(f, s)}`, align: 'start', ...row }, { id: `total:${s}`, x: x + sheet.w - 34, text: String(v.scores[s] ?? 0), align: 'end', ...row });
    });
  } else if (v.phase === 'pass') {
    labels.push({ id: 'dir', x: centre.x, y: centre.y + card.h / 2 + (narrow ? 24 : 30), text: ARROW[v.passDir] ?? '', size: narrow ? 18 : 24, look: 'strong' });
  } else {
    const shown = holding ? v.lastTrick!.cards : v.trick;
    for (const { seat, card: c } of shown) {
      const won = holding && seat === v.lastTrick!.winner;
      items.push({
        id: `trick:${seat}`,
        piece: `card:${c}`,
        from: `seat:${seat}`,
        // Whoever takes the trick gathers it in.
        to: holding ? `taken:${v.lastTrick!.winner}` : undefined,
        kind: 'card',
        ...spots[around.indexOf(seat)],
        ...card,
        card: c,
        shade: false,
        won,
        label: `${formatSeat(f, seat)} played ${cardName(c)}${won ? ', won trick' : seat === shown[0].seat ? ', led' : ''}`,
      });
    }
  }

  // Your hand. Cards you have chosen to pass lie on the table; the rest close up.
  const passing = v.phase === 'pass' ? [...staged, ...v.myPicks] : [];
  const target = v.phase === 'pass' ? `seat:${around[{ left: 1, across: 2, right: 3, hold: 0 }[v.passDir]]}` : undefined;
  const kept = v.hand.filter((c) => !passing.includes(c));
  const lay = handLayout(kept.length, narrow ? { x: W / 2, bottom: H - 6, width: W - 6, card, perRow: 7, peek: 66, step: 56 } : { x: W / 2 + 74, bottom: H - 6, width: 900, card, step: 70, arc: 16, spread: 7 });
  const came = received(f, v.seats);
  const north = `seat:${around[2]}`;
  // Anywhere above your hand counts as the table, so a card needs only a short pull.
  const top = Math.min(...lay.map((l) => l.y), H - card.h);
  const cloth = top - card.h * 0.1;
  const next = v.phase === 'pass' ? slots[staged.length] : spots[0];
  const handing = mine && !holding;
  if (handing && v.phase !== 'over' && next) items.push({ id: 'table', kind: 'zone', unseen: true, x: 0, y: 0, w: W, h: cloth, label: '', dropTarget: true, rest: { ...next, ...card } });
  if (staged.length) items.push({ id: 'hand', kind: 'zone', unseen: true, x: 0, y: top - card.h * 0.3, w: W, h: H - top + card.h * 0.3, label: '', dropTarget: true });
  const chosenCard = (pending as { card?: string } | null)?.card;
  for (const c of v.hand) {
    const slot = passing.indexOf(c);
    const at = slot >= 0 ? slots[slot] : lay[kept.indexOf(c)];
    let move: Json | undefined;
    let moveIndex: number | undefined;
    let select: string | undefined;
    let verb = '';
    const isStaged = batchPass && staged.includes(c);
    const isPicked = !batchPass && v.phase === 'pass' && v.myPicks.includes(c);
    if (batchPass) {
      const next = isStaged ? staged.filter((x) => x !== c) : staged.length < 3 ? [...staged, c].sort(byHandOrder) : null;
      if (next) select = `${v.handNo}:${next.join(',')}`;
      if (next?.length === 3) move = { kind: 'pass', cards: next };
      if (!isStaged && next) moveIndex = move ? indexOf(f.legalMoves, move) : f.legalMoves.length > 0 ? 0 : undefined;
      verb = isStaged ? ', picked to pass' : next ? ', pass' : '';
    } else {
      move = { kind: v.phase === 'pass' ? 'pass' : 'play', card: c };
      moveIndex = indexOf(f.legalMoves, move);
      verb = isPicked ? ', passed' : moveIndex !== undefined ? `, ${v.phase === 'pass' ? 'pass' : 'play'}` : '';
    }
    const playing = v.phase === 'play' && mine && !holding;
    const legal = moveIndex !== undefined;
    items.push({
      id: `hand:${c}`,
      piece: `card:${c}`,
      from: came.get(c) ?? north,
      to: slot >= 0 ? target : undefined,
      kind: 'card',
      ...at,
      // The cards you may play stand up from the rest.
      y: at.y - (playing && legal ? 14 : 0),
      ...card,
      card: c,
      shade: playing && !legal,
      won: false,
      select,
      move,
      about: cardPoints(c) ? `Whoever takes this card scores ${pts(cardPoints(c))}.` : 'No points. The highest card of the suit led takes the trick.',
      moveIndex,
      draggable: handing && (move !== undefined || select !== undefined) && !isPicked,
      onto: [isStaged ? 'hand' : 'table'],
      swing: true,
      selected: isStaged || (v.phase === 'play' && chosenCard === c),
      pressed: isPicked || undefined,
      raise: slot >= 0 ? 5 : narrow ? 18 : 26,
      label: `${cardName(c)}${cardPoints(c) ? `, ${pts(cardPoints(c))}` : ''}${verb}`,
      data: { card: c },
    });
  }

  return {
    width: W,
    height: H,
    status: status(f, v, staged.length),
    badge: badge(v),
    confirmLabel: confirmLabel(v, pending),
    holding,
    items,
    labels,
    figures,
    places: v.phase === 'pass' ? slots : v.phase === 'play' ? spots : [],
    card,
    taken: holding ? { by: `trick:${v.lastTrick!.winner}`, points: v.lastTrick!.points, queen: v.lastTrick!.cards.some((c) => c.card === 'QS') } : null,
  };
}

/** The last trick in words, for screen readers. */
export function lastTrickWords(f: Frame): string | null {
  const last = (f.view as unknown as View).lastTrick;
  return last && `Last trick: ${formatSeat(f, last.winner)} won ${last.cards.map((c) => cardShort(c.card)).join(' ')} for ${pts(last.points)}`;
}
