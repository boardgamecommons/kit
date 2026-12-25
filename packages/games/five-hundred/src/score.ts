// The bids, what each is worth on the Avondale table, and what a hand scores. The rules, the bots and the table share it.

/** Seats at a table of four take turns: the first and third are Gold. At a table of three everyone plays for themselves. */
export const TEAMS = ['Gold', 'Silver'] as const;

/** What may be bid, lowest first. `N` is no trumps. */
export const STRAINS = ['S', 'C', 'D', 'H', 'N'] as const;
export const LEVELS = [6, 7, 8, 9, 10] as const;
/** Lose every trick. It ranks above every bid of seven and below every bid of eight. */
export const MISERE = 'misere';
/** The same with the bidder's hand face up once the first trick is over. It ranks between ten diamonds and ten hearts. */
export const OPEN_MISERE = 'open-misere';

/** Every bid, lowest first: `6-S` up to `10-N`, with the two miseres in their places. */
export const BIDS: readonly string[] = LEVELS.flatMap((n) => STRAINS.flatMap((s) => [...(n === 8 && s === 'S' ? [MISERE] : []), ...(n === 10 && s === 'H' ? [OPEN_MISERE] : []), `${n}-${s}`]));

export const isMisere = (bid: string): boolean => bid === MISERE || bid === OPEN_MISERE;
/** The tricks a bid promises. None for a misere. */
export const levelOf = (bid: string): number => (isMisere(bid) ? 0 : Number(bid.slice(0, -2)));
/** Whether a bid may be made over the one that stands, if any: only a higher one, and a misere only over a bid of seven. */
export const mayFollow = (bid: string, stands: string | null): boolean => (stands === null || BIDS.indexOf(bid) > BIDS.indexOf(stands)) && (bid !== MISERE || (stands !== null && levelOf(stands) === 7));
/** The suit it makes trumps, or null for no trumps and the miseres. */
export const trumpOf = (bid: string): string | null => (isMisere(bid) || bid.endsWith('N') ? null : bid.slice(-1));

/** The Avondale table: six spades is 40, each suit up is 20 more and each trick 100 more. */
export function bidValue(bid: string): number {
  if (isMisere(bid)) return bid === MISERE ? 250 : 500;
  return 40 + (levelOf(bid) - 6) * 100 + (STRAINS as readonly string[]).indexOf(bid.slice(-1)) * 20;
}

/** All ten tricks score at least this. */
export const SLAM = 250;
/** Each trick the other side takes is worth this to whoever took it, except in a misere. */
export const TRICK = 10;
/** Where the game is won, and with a minus sign where it is lost. */
export const TARGET = 500;

export const made = (bid: string, taken: number): boolean => (isMisere(bid) ? taken === 0 : taken >= levelOf(bid));

/** What the bidder's side scores for `taken` tricks, which is less than nothing when the bid fails. */
export function bidPoints(bid: string, taken: number): number {
  const value = bidValue(bid);
  if (!made(bid, taken)) return -value;
  return taken === 10 ? Math.max(value, SLAM) : value;
}
