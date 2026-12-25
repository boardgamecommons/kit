// How calls, contracts and scores are written and said. The table, the move log and the story share it.
import { SUIT_WORD, type Suit } from '@boardgamecommons/presentation';
import { TEAMS, isBid, levelOf, strainOf, type Contract } from '../src/score.ts';

export const SIGN: Record<string, string> = { C: '♣', D: '♦', S: '♠', H: '♥' };
export const plural = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'}`;
export const bidSuit = (call: string): Suit | undefined => (isBid(call) && strainOf(call) !== 'N' ? (strainOf(call) as Suit) : undefined);
/** `4 hearts`, `1 spade`, `3 no trumps`, `pass`, `double`. */
export function callName(call: string): string {
  if (!isBid(call)) return call;
  const [level, suit] = [levelOf(call), SUIT_WORD[strainOf(call)] ?? 'no trumps'];
  return `${level} ${level === 1 ? suit.slice(0, -1) : suit}`;
}
/** `4♥`, `3NT`, `Pass`, `×2`. */
export const callText = (call: string): string => (isBid(call) ? `${levelOf(call)}${SIGN[strainOf(call)] ?? 'NT'}` : { pass: 'Pass', double: '×2', redouble: '×4' }[call]!);
export const contractText = (c: Contract): string => `${callText(c.bid)}${c.doubled > 1 ? ` ×${c.doubled}` : ''}`;
export const contractName = (c: Contract): string => `${callName(c.bid)}${c.doubled > 1 ? (c.doubled === 2 ? ' doubled' : ' redoubled') : ''}`;
/** How a contract ended: `made`, `made with 2 over`, `1 down`. */
export function ending(c: Contract, taken: number): string {
  const over = taken - 6 - levelOf(c.bid);
  return over < 0 ? `${-over} down` : over ? `made with ${over} over` : 'made';
}
const SHORT: Record<string, string> = { [TEAMS[0]]: 'N–S', [TEAMS[1]]: 'E–W' };
export const shortSide = (side: string): string => SHORT[side] ?? side;
export const capital = (s: string): string => s[0].toUpperCase() + s.slice(1);
/** `You bid`, `Maya bids`. */
export const possessive = (name: string): string => (name === 'You' ? 'Your' : `${name}’s`);
