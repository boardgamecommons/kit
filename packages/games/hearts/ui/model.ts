// Hearts' semantic presentation model: four seats round the table, the trick or the pass in the middle, and
// your hand. The PixiJS stage (draw.ts), the Compatibility renderer (compat.tsx) and the mirror read it.
import type { Frame, ToGame } from '@boardgamecommons/core';
import { indexOf, type Item, type Scene } from '@boardgamecommons/presentation';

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

export const SUIT_SYM: Record<string, string> = { C: '♣', D: '♦', S: '♠', H: '♥' };
const SUIT_WORD: Record<string, string> = { C: 'clubs', D: 'diamonds', S: 'spades', H: 'hearts' };
const RANK_WORD: Record<string, string> = { J: 'Jack', Q: 'Queen', K: 'King', A: 'Ace' };
const NUMBER = ['', '', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten'];
const DIR: Record<string, string> = { left: 'Pass 3 cards left', right: 'Pass 3 cards right', across: 'Pass 3 cards across', hold: 'Keep your hand: no pass' };

export const suit = (c: string) => c.slice(-1);
export const rank = (c: string) => c.slice(0, -1);
export const red = (c: string) => suit(c) === 'H' || suit(c) === 'D';
export const cardShort = (c: string) => `${rank(c)}${SUIT_SYM[suit(c)]}`;
const cardName = (c: string) => `${RANK_WORD[rank(c)] ?? NUMBER[Number(rank(c))] ?? rank(c)} of ${SUIT_WORD[suit(c)]}`;

export function seatLabel(f: Frame, seat: string): string {
  if (f.seat === seat) return `${seat} (You)`;
  return f.bots.includes(seat) ? `${seat} (Bot)` : seat;
}

export type Thing =
  | (Item & { kind: 'hand'; card: string; legal: boolean; picked: boolean })
  | (Item & { kind: 'played'; card: string; led: boolean })
  | (Item & { kind: 'slot'; note: string })
  | (Item & { kind: 'seat'; index: number; name: string; score: number; detail: string; active: boolean })
  | (Item & { kind: 'note'; text: string; big: boolean });
export type HeartsScene = Scene<Thing> & { holding?: boolean };

function parseStaged(local: string | null, v: View, pending: ToGame['pending']): string[] {
  const p = pending as { kind?: string; cards?: unknown } | null;
  if (p?.kind === 'pass' && Array.isArray(p.cards)) {
    return p.cards.filter((c): c is string => typeof c === 'string' && v.hand.includes(c)).slice(0, 3);
  }
  if (!local) return [];
  const prefix = `${v.handNo}:`;
  if (!local.startsWith(prefix)) return [];
  const raw = local.slice(prefix.length);
  if (!raw) return [];
  return raw.split(',').filter((c, i, a) => v.hand.includes(c) && a.indexOf(c) === i).slice(0, 3);
}

function status(f: Frame, v: View, stagedCount: number): string {
  if (f.outcome) return `Game over: ${f.outcome.winners.map((w) => seatLabel(f, w)).join(' and ')} won.`;
  const mine = f.seat !== null && f.activeSeats.includes(f.seat);
  if (v.phase === 'pass') {
    if (!mine) return f.seat ? 'Waiting for the others to choose their pass…' : 'Watching the pass.';
    if (v.myPicks.length === 0) {
      if (stagedCount === 3) return `Your turn: 3 cards ready to pass ${v.passDir}.`;
      const left = 3 - stagedCount;
      return `Your turn: choose ${left}${stagedCount > 0 ? ' more' : ''} card${left === 1 ? '' : 's'} to pass ${v.passDir}.`;
    }
    const left = 3 - v.myPicks.length;
    return `Your turn: choose ${left} more card${left === 1 ? '' : 's'} to pass ${v.passDir}.`;
  }
  if (mine) {
    if (!v.trick.length) return v.tricksDone === 0 ? 'Your turn: lead the Two of clubs.' : 'Your turn: lead a card.';
    return `Your turn: follow ${SUIT_WORD[suit(v.trick[0].card)]} if you can.`;
  }
  return v.turn ? `Waiting for ${seatLabel(f, v.turn)}…` : 'Watching.';
}

function badge(v: View): string {
  if (v.phase === 'pass') return `Hand ${v.handNo + 1} · Passing`;
  if (v.phase === 'over') return `Hand ${v.handNo + 1} · Finished`;
  return `Hand ${v.handNo + 1} · Trick ${Math.min(v.tricksDone + 1, 13)}/13${v.broken ? ' · ♥' : ''}`;
}

function confirmLabel(v: View, pending: ToGame['pending']): string | undefined {
  const p = pending as { kind?: string; card?: string; cards?: string[] } | null;
  if (!p) return undefined;
  if (p.kind === 'pass') return DIR[v.passDir] ?? 'Pass 3 cards';
  if (p.kind === 'play' && typeof p.card === 'string') return `Play ${cardShort(p.card)}`;
  return undefined;
}

export function model({ frame: f, pending }: ToGame, narrow: boolean, local: string | null = null, extra?: unknown): HeartsScene {
  const v = f.view as unknown as View;
  const holding = Boolean(extra) && v.phase === 'play' && v.lastTrick !== null;
  const key = pending === null ? null : JSON.stringify(pending);
  const [W, H] = narrow ? [420, 640] : [960, 600];
  const card = narrow ? { w: 56, h: 80 } : { w: 64, h: 92 };
  const items: Thing[] = [];
  const me = f.seat ? Math.max(0, v.seats.indexOf(f.seat)) : 0;
  // Compass positions, counted clockwise from you: you, then west, north, east.
  const around = [0, 1, 2, 3].map((k) => (me + k) % 4);
  const centre = { x: W / 2, y: narrow ? 250 : 250 };
  const gap = narrow ? 64 : 84;
  const spots = [
    { x: centre.x, y: centre.y + gap }, // you
    { x: centre.x - gap * 1.25, y: centre.y }, // west
    { x: centre.x, y: centre.y - gap }, // north
    { x: centre.x + gap * 1.25, y: centre.y }, // east
  ];

  const batchPass = v.phase === 'pass' && v.myPicks.length === 0 && f.seat !== null && f.activeSeats.includes(f.seat);
  const staged = batchPass ? parseStaged(local, v, pending) : [];
  const byHandOrder = (a: string, b: string) => v.hand.indexOf(a) - v.hand.indexOf(b);

  // Seat plates round the table edge.
  const plate = narrow ? { w: 128, h: 58 } : { w: 190, h: 70 };
  const plates = narrow
    ? [{ x: W / 2 - plate.w / 2, y: 392 }, { x: 8, y: 92 }, { x: W / 2 - plate.w / 2, y: 8 }, { x: W - plate.w - 8, y: 92 }]
    : [{ x: W / 2 - plate.w / 2, y: 388 }, { x: 24, y: centre.y - plate.h / 2 }, { x: W / 2 - plate.w / 2, y: 16 }, { x: W - plate.w - 24, y: centre.y - plate.h / 2 }];
  around.forEach((s, k) => {
    const seat = v.seats[s];
    const chosenCount = k === 0 && batchPass ? staged.length : (v.picked[seat] ?? 0);
    const detail = v.phase === 'pass' ? `${chosenCount}/3 chosen` : `${v.handSizes[seat] ?? 0} cards, +${v.handPoints[seat] ?? 0}`;
    items.push({ id: `seat:${seat}`, kind: 'seat', ...plates[k], ...plate, index: s, name: k === 0 && f.seat ? 'You' : seatLabel(f, seat), score: v.scores[seat] ?? 0, detail, active: f.activeSeats.includes(seat), label: `${seatLabel(f, seat)}: ${v.scores[seat] ?? 0} points, ${detail}` });
  });

  if (v.phase === 'over') {
    const ranked = [...v.seats].sort((a, b) => (v.scores[a] ?? 0) - (v.scores[b] ?? 0));
    items.push({ id: 'over', kind: 'note', x: centre.x - 160, y: centre.y - 70, w: 320, h: 140, big: true, text: ranked.map((s, i) => `${i + 1}. ${seatLabel(f, s)}: ${v.scores[s] ?? 0}`).join('\n'), label: `Final scores: ${ranked.map((s) => `${seatLabel(f, s)} ${v.scores[s] ?? 0}`).join(', ')}` });
  } else if (v.phase === 'pass') {
    const pendingCard = (pending as { kind?: string; card?: string } | null)?.kind === 'pass' && typeof (pending as { card?: string }).card === 'string' ? (pending as { card: string }).card : null;
    items.push({ id: 'dir', kind: 'note', x: centre.x - 150, y: centre.y - gap - 20, w: 300, h: 40, big: false, text: DIR[v.passDir] ?? v.passDir, label: DIR[v.passDir] ?? v.passDir });
    for (let i = 0; i < 3; i++) {
      const at = batchPass ? (staged[i] ?? null) : (v.myPicks[i] ?? (i === v.myPicks.length ? pendingCard : null));
      const x = centre.x + (i - 1) * (card.w + 14) - card.w / 2;
      if (at) {
        const deselect = batchPass ? `${v.handNo}:${staged.filter((c) => c !== at).join(',')}` : undefined;
        items.push({
          id: `pass:${i}`,
          kind: 'played',
          x,
          y: centre.y - card.h / 2,
          ...card,
          card: at,
          led: false,
          select: deselect,
          selected: batchPass ? true : undefined,
          label: batchPass ? `Remove ${cardName(at)} from pass` : `Passing ${cardName(at)}`,
        });
      } else {
        items.push({ id: `pass:${i}`, kind: 'slot', x, y: centre.y - card.h / 2, ...card, note: String(i + 1), label: `Pass slot ${i + 1}, empty` });
      }
    }
  } else {
    const shownTrick = holding && v.lastTrick ? v.lastTrick.cards : v.trick;
    const played = new Map(shownTrick.map((t, i) => [t.seat, { card: t.card, led: holding && v.lastTrick ? t.seat === v.lastTrick.winner : i === 0 }]));
    around.forEach((s, k) => {
      const seat = v.seats[s];
      const at = played.get(seat);
      const x = spots[k].x - card.w / 2;
      const y = spots[k].y - card.h / 2;
      if (at) items.push({ id: `trick:${seat}`, kind: 'played', x, y, ...card, card: at.card, led: at.led, label: `${seatLabel(f, seat)} played ${cardName(at.card)}${holding && v.lastTrick?.winner === seat ? ', won trick' : at.led ? ', led' : ''}` });
      else items.push({ id: `trick:${seat}`, kind: 'slot', x, y, ...card, note: v.turn === seat ? 'Next' : '', label: `${seatLabel(f, seat)} has not played` });
    });
  }

  // Your hand: one fan on a wide table, two rows on a phone so every card stays a 44 px target.
  const kind = v.phase === 'pass' ? 'pass' : 'play';
  const perRow = narrow ? 7 : 13;
  const step = narrow ? 58 : Math.min(card.w + 6, (W - 48 - card.w) / Math.max(1, Math.min(perRow, v.hand.length) - 1));
  v.hand.forEach((c, i) => {
    const row = Math.floor(i / perRow);
    const inRow = Math.min(perRow, v.hand.length - row * perRow);
    const col = i % perRow;
    const left = (W - (card.w + step * (inRow - 1))) / 2;
    const points = c === 'QS' ? 13 : suit(c) === 'H' ? 1 : 0;
    if (batchPass) {
      const isSelected = staged.includes(c);
      const canAdd = !isSelected && staged.length < 3;
      const nextStaged = isSelected ? staged.filter((x) => x !== c) : canAdd ? [...staged, c].sort(byHandOrder) : null;
      const move = nextStaged && nextStaged.length === 3 ? { kind: 'pass', cards: nextStaged } : undefined;
      const moveIndex = canAdd ? (move ? indexOf(f.legalMoves, move) : f.legalMoves.length > 0 ? 0 : undefined) : undefined;
      items.push({
        id: `hand:${c}`,
        kind: 'hand',
        x: left + col * step,
        y: H - (narrow ? 2 - row : 1) * (card.h + 10) - 6,
        ...card,
        card: c,
        legal: canAdd || isSelected,
        picked: false,
        select: nextStaged !== null ? `${v.handNo}:${nextStaged.join(',')}` : undefined,
        move,
        moveIndex,
        selected: isSelected,
        tag: isSelected ? '✓ Pick' : canAdd ? 'Pass' : undefined,
        label: `${cardName(c)}${points ? `, ${points} point${points > 1 ? 's' : ''}` : ''}${isSelected ? ', selected to pass' : canAdd ? ', pass' : ''}`,
        data: { card: c },
      });
    } else {
      const move = { kind, card: c };
      const moveIndex = indexOf(f.legalMoves, move);
      const selected = key === JSON.stringify(move);
      const picked = v.phase === 'pass' && v.myPicks.includes(c);
      items.push({
        id: `hand:${c}`,
        kind: 'hand',
        x: left + col * step,
        y: H - (narrow ? 2 - row : 1) * (card.h + 10) - 6,
        ...card,
        card: c,
        legal: moveIndex !== undefined,
        picked,
        move,
        moveIndex,
        selected,
        tag: selected ? '✓ Pick' : picked ? 'Passed' : moveIndex !== undefined ? (kind === 'pass' ? 'Pass' : 'Play') : undefined,
        label: `${cardName(c)}${points ? `, ${points} point${points > 1 ? 's' : ''}` : ''}${moveIndex !== undefined ? `, ${kind}` : ''}`,
        data: { card: c },
      });
    }
  });
  return { width: W, height: H, status: status(f, v, staged.length), badge: badge(v), confirmLabel: confirmLabel(v, pending), holding, items };
}

/** A card's ink. Shared by both renderers, so it lives here, not in draw.ts. */
export const ink = (card: string) => (red(card) ? '#b0201a' : '#1d1b18');
