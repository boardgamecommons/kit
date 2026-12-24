// Plain-text Move Log formatter for Hearts events. No HTML, no DOM dependencies.
import type { GameEvent, SeatId } from '@boardgamecommons/core';

const SUIT_SYM: Record<string, string> = { C: '♣', D: '♦', S: '♠', H: '♥' };
const SUIT_WORD: Record<string, string> = { C: 'clubs', D: 'diamonds', S: 'spades', H: 'hearts' };
const RANK_WORD: Record<string, string> = { J: 'Jack', Q: 'Queen', K: 'King', A: 'Ace' };
const NUMBER = ['', '', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten'];

const suit = (c: string) => c.slice(-1);
const rank = (c: string) => c.slice(0, -1);
const cardName = (c: string) => `${RANK_WORD[rank(c)] ?? NUMBER[Number(rank(c))] ?? rank(c)} of ${SUIT_WORD[suit(c)] ?? suit(c)}`;
const shortCard = (c: string) => `${rank(c)}${SUIT_SYM[suit(c)] ?? suit(c)}`;

export function describeEvent(event: GameEvent, seatNames: Record<SeatId, string>): string | null {
  const who = (seat: unknown) => (typeof seat === 'string' ? seatNames[seat] ?? seat : 'Unknown');
  switch (event.type) {
    case 'hearts.play':
      return typeof event.card === 'string' ? `played ${cardName(event.card)} (${shortCard(event.card)})` : null;
    case 'hearts.trick-won': {
      const cards = Array.isArray(event.cards) ? event.cards.filter((c): c is string => typeof c === 'string') : [];
      const pts = typeof event.points === 'number' ? event.points : 0;
      const ptLabel = pts > 0 ? `+${pts} pt${pts === 1 ? '' : 's'}` : '0 pts';
      const detail = cards.length ? `${ptLabel}: ${cards.map(shortCard).join(', ')}` : ptLabel;
      return `${who(event.seat)} won the trick (${detail})`;
    }
    case 'hearts.hand-scored': {
      const hand = typeof event.hand === 'number' ? event.hand : 1;
      const points = event.points && typeof event.points === 'object' && !Array.isArray(event.points) ? (event.points as Record<string, unknown>) : {};
      const scores = event.scores && typeof event.scores === 'object' && !Array.isArray(event.scores) ? (event.scores as Record<string, unknown>) : {};
      const moon = typeof event.moon === 'string' ? event.moon : null;
      const breakdown = Object.entries(points)
        .map(([s, p]) => `${who(s)} ${Number(p) < 0 ? '−' : '+'}${Math.abs(Number(p))}${typeof scores[s] === 'number' ? ` (${scores[s]})` : ''}`)
        .join(', ');
      const moonNote = moon ? ` (${who(moon)} shot the moon!)` : '';
      return breakdown ? `Hand ${hand} scored${moonNote} — ${breakdown}` : `Hand ${hand} scored${moonNote}`;
    }
    case 'hearts.pass-pick':
      return 'chose a card to pass';
    case 'hearts.pass-received': {
      const cards = Array.isArray(event.cards) ? event.cards.filter((c): c is string => typeof c === 'string') : [];
      return cards.length ? `${who(event.seat)} received ${cards.map(shortCard).join(', ')} from ${who(event.from)}` : null;
    }
    case 'hearts.pass-done':
      return typeof event.direction === 'string' ? `passing ${event.direction} complete` : 'passing complete';
    case 'hearts.deal': {
      const hand = typeof event.hand === 'number' ? event.hand : 1;
      const dir = typeof event.direction === 'string' ? event.direction : '';
      return dir ? `Hand ${hand} dealt (${dir === 'hold' ? 'no pass' : `pass ${dir}`})` : `Hand ${hand} dealt`;
    }
    case 'hearts.game-over': {
      const winners = Array.isArray(event.winners) ? event.winners.filter((w): w is string => typeof w === 'string') : [];
      return winners.length ? `Game over — ${winners.map(who).join(' and ')} won` : 'Game over';
    }
    default:
      return null;
  }
}

/** For players who hear the table: card names instead of suit signs. A finished trick says who took it, as its cards were said one by one. */
export function sayEvent(event: GameEvent, seatNames: Record<SeatId, string>): string | null {
  const who = (seat: unknown) => (typeof seat === 'string' ? seatNames[seat] ?? seat : 'Unknown');
  switch (event.type) {
    case 'hearts.play':
      return typeof event.card === 'string' ? `played ${cardName(event.card)}` : null;
    case 'hearts.trick-won': {
      const points = Number(event.points) || 0;
      return `${who(event.seat)} won the trick${points ? `, ${points} point${points === 1 ? '' : 's'}` : ''}`;
    }
    case 'hearts.pass-received': {
      const cards = Array.isArray(event.cards) ? event.cards.filter((c): c is string => typeof c === 'string') : [];
      return cards.length ? `${who(event.seat)} received ${cards.map(cardName).join(', ')} from ${who(event.from)}` : null;
    }
    case 'hearts.hand-scored': {
      const scores = event.scores && typeof event.scores === 'object' && !Array.isArray(event.scores) ? Object.entries(event.scores) : [];
      const moon = typeof event.moon === 'string' ? `${who(event.moon)} shot the moon. ` : '';
      return `${moon}Scores: ${scores.map(([s, n]) => `${who(s)} ${n}`).join(', ')}`;
    }
    // The status line says which way to pass, and the shell says who won.
    case 'hearts.pass-pick':
    case 'hearts.pass-done':
    case 'hearts.deal':
    case 'hearts.game-over':
      return null;
    default:
      return describeEvent(event, seatNames);
  }
}
