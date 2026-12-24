// Hearts' semantic presentation model: three opponents holding fans of cards, the trick or the pass in the middle, and your
// hand. Both renderers (through art.ts) and the mirror read it. A card is one piece wherever it lies, so it travels.
import { SEAT_SHAPES, type Frame, type Json, type ToGame } from '@boardgamecommons/core';
import { cardName, cardShort, cardSuit as suit, cardTable, formatSeat, indexOf, scoreSheet, SUIT_WORD, trickItems, type CardScene, type CardThing, type FigureSpot, type Label } from '@boardgamecommons/presentation';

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

const DIR: Record<string, string> = { left: 'Pass 3 cards left', right: 'Pass 3 cards right', across: 'Pass 3 cards across', hold: 'Keep your hand: no pass' };
const ARROW: Record<string, string> = { left: '← Pass left', right: 'Pass right →', across: '↑ Pass across' };

const cardPoints = (c: string) => (c === 'QS' ? 13 : suit(c) === 'H' ? 1 : 0);
const pts = (n: number) => `${n} point${n === 1 ? '' : 's'}`;

export type Thing = CardThing;
export interface HeartsScene extends CardScene {
  holding: boolean;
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
  const table = cardTable(narrow);
  const { width: W, height: H, card, centre } = table;
  const items: Thing[] = [];
  const labels: Label[] = [];
  const me = f.seat ? Math.max(0, v.seats.indexOf(f.seat)) : 0;
  // Clockwise from you: you, then west, north, east.
  const around = [0, 1, 2, 3].map((k) => v.seats[(me + k) % 4]);
  const mine = f.seat !== null && f.activeSeats.includes(f.seat);

  const batchPass = v.phase === 'pass' && v.myPicks.length === 0 && mine;
  const staged = batchPass ? parseStaged(local, v, pending) : [];
  const byHandOrder = (a: string, b: string) => v.hand.indexOf(a) - v.hand.indexOf(b);

  const won = tricks(f, holding);
  const figures: FigureSpot[] = [];
  around.forEach((seat, k) => {
    const name = formatSeat(f, seat);
    const score = v.scores[seat] ?? 0;
    // Once the match is over, the last hand is already in the score.
    const taken = v.phase === 'over' ? 0 : (v.handPoints[seat] ?? 0);
    const cards = v.handSizes[seat] ?? 0;
    const active = !f.outcome && f.activeSeats.includes(seat);
    const at = table.seat(k);
    const chosen = k === 0 && batchPass ? staged.length : (v.picked[seat] ?? 0);
    items.push({ id: `seat:${seat}`, kind: 'seat', ...at.box, cards: k === 0 ? 0 : cards, you: k === 0, active, label: `${name}: ${score} points${v.phase === 'over' ? '' : v.phase === 'pass' ? `, ${chosen}/3 chosen` : `, ${cards} cards, +${taken} this hand`}` });
    figures.push({ seat, ...at.figure });
    items.push({ id: `taken:${seat}`, kind: 'taken', ...at.pile, tricks: won[seat] ?? 0, label: won[seat] ? `${name} took ${won[seat]} trick${won[seat] === 1 ? '' : 's'}` : '' });
    const shape = SEAT_SHAPES[v.seats.indexOf(seat) % SEAT_SHAPES.length];
    labels.push(...table.words(k, seat, `${shape} ${name}`, `${score}${taken ? `\u2002+${taken}` : ''}`));
  });

  const { spots } = table;
  const slots = table.row(3);

  if (v.phase === 'over') {
    const ranked = [...v.seats].sort((a, b) => (v.scores[a] ?? 0) - (v.scores[b] ?? 0));
    const rows = ranked.map((s) => ({ id: s, name: formatSeat(f, s), total: String(v.scores[s] ?? 0), won: Boolean(f.outcome?.winners.includes(s)) }));
    const sheet = scoreSheet(table, rows, `Final scores: ${rows.map((r) => `${r.name} ${r.total}`).join(', ')}`);
    items.push(sheet.item);
    labels.push(...sheet.labels);
  } else if (v.phase === 'pass') {
    labels.push({ id: 'dir', x: centre.x, y: centre.y + card.h / 2 + (narrow ? 24 : 30), text: ARROW[v.passDir] ?? '', size: narrow ? 18 : 24, look: 'strong' });
  } else {
    items.push(...trickItems(f, table, around, holding ? v.lastTrick!.cards : v.trick, holding ? v.lastTrick!.winner : null));
  }

  // Your hand. Cards you have chosen to pass lie on the table; the rest close up.
  const passing = v.phase === 'pass' ? [...staged, ...v.myPicks] : [];
  const target = v.phase === 'pass' ? `seat:${around[{ left: 1, across: 2, right: 3, hold: 0 }[v.passDir]]}` : undefined;
  const kept = v.hand.filter((c) => !passing.includes(c));
  const lay = table.hand(kept.length);
  const came = received(f, v.seats);
  const north = `seat:${around[2]}`;
  const top = Math.min(...lay.map((l) => l.y), H - card.h);
  const next = v.phase === 'pass' ? slots[staged.length] : spots[0];
  const handing = mine && !holding;
  if (handing && v.phase !== 'over' && next) items.push({ id: 'table', kind: 'zone', unseen: true, ...table.cloth(lay, next), label: '', dropTarget: true });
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
