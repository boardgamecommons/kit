// How bids and scores are written and said. The table, the move log and the story share it.
import { SUIT_WORD, type Suit } from '@boardgamecommons/presentation';
import { MISERE, isMisere, levelOf, trumpOf } from '../src/score.ts';

export const SIGN: Record<string, string> = { C: '♣', D: '♦', S: '♠', H: '♥' };
export const plural = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'}`;
/** `7 hearts`, `8 no trumps`, `open misère`. */
export const bidName = (bid: string): string => (isMisere(bid) ? (bid === MISERE ? 'misère' : 'open misère') : `${levelOf(bid)} ${SUIT_WORD[trumpOf(bid) ?? ''] ?? 'no trumps'}`);
/** `7♥`, `8NT`, `Open misère`. */
export const bidText = (bid: string): string => (isMisere(bid) ? (bid === MISERE ? 'Misère' : 'Open misère') : `${levelOf(bid)}${SIGN[trumpOf(bid) ?? ''] ?? 'NT'}`);
export const bidSuit = (bid: string): Suit | undefined => (trumpOf(bid) as Suit | null) ?? undefined;
/** With a proper minus sign. */
export const score = (n: number): string => (n < 0 ? `−${-n}` : String(n));
export const signed = (n: number): string => (n > 0 ? `+${n}` : score(n));
/** For a screen reader, which skips a minus sign. */
export const spoken = (n: number): string => (n < 0 ? `minus ${-n}` : String(n));
export const capital = (s: string): string => s[0].toUpperCase() + s.slice(1);
